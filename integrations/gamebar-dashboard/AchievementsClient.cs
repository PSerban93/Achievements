using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace AchievementsDashboard;

public sealed record GameSummary(
    string ConfigName, string Name, string Platform, int Unlocked, int Total, int Percent,
    bool Platinum, double LastActivityMs, double PlaytimeMs, string? CoverUri);

public sealed record Library(string? ActiveConfigName, string Language, List<GameSummary> Games);

public sealed record Trophy(
    string Id, string Name, string Description, bool Concealed, bool Unlocked, double? EarnedTimeMs,
    double? RarityPercent, double? Progress, double? MaxProgress, string Grade, string GradeSource, string? ImageUri);

public sealed record Game(
    string ConfigName, string Name, string Platform, string? HeroUri, string? CoverUri,
    double PlaytimeMs, int Unlocked, int Total, List<Trophy> Achievements);

public sealed record Request(
    string Type, int ProtocolVersion, string KnownRevision, string ImageCacheDirectory, string ConfigName, string AchievementId);

/// <summary>A page of the dashboard: a game, or one of its trophies.</summary>
public sealed record Place(string ConfigName, string TrophyId, bool FullScreen = false);

public sealed record Response(string Status, string? Revision, string? Error, Library? Library, Game? Game, Place? Open);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(Request))]
[JsonSerializable(typeof(Response))]
internal sealed partial class ProtocolJson : JsonSerializerContext;

public enum ConnectionState { Ok, AppClosed, AppOutdated }

/// <summary>
/// Talks to Achievements over the private named pipe that the desktop app creates inside this
/// package's AppContainer. Every request is one JSON line, answered by one JSON line.
/// </summary>
public sealed class AchievementsClient
{
    private const string PipeName = @"LOCAL\AchievementsJokerVerseGameBar";
    private const int MaxResponseBytes = 16 * 1024 * 1024;
    private readonly SemaphoreSlim _gate = new(1, 1);

    public ConnectionState State { get; private set; } = ConnectionState.Ok;

    /// <summary>
    /// Keeps this page above the game and the game silent for as long as the page is in front.
    /// A page that was just opened is also brought to the front: Windows often does not do it.
    /// </summary>
    public Task<Response?> ShowOverlayAsync(bool opened, CancellationToken token) =>
        SendAsync(opened ? "open-overlay" : "show-overlay", "", "", token);

    /// <summary>Tells that Game Bar has opened. The answer may ask for a page, such as the trophy just earned.</summary>
    public Task<Response?> WidgetShownAsync(CancellationToken token) => SendAsync("widget-shown", "", "", token);

    public Task<Response?> CloseGameBarAsync(CancellationToken token) => SendAsync("close-game-bar", "", "", token);

    public Task<Response?> ReturnToWidgetAsync(Place? place, CancellationToken token) =>
        SendAsync("return-to-widget", place?.ConfigName ?? "", "", token, place?.TrophyId ?? "");

    public Task<Response?> GetLibraryAsync(string knownRevision, CancellationToken token) =>
        SendAsync("get-library", "", knownRevision, token);

    public Task<Response?> GetGameAsync(string configName, string knownRevision, CancellationToken token) =>
        SendAsync("get-game", configName, knownRevision, token);

    private async Task<Response?> SendAsync(string type, string configName, string revision, CancellationToken token,
        string achievementId = "")
    {
        await _gate.WaitAsync(token);
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(TimeSpan.FromSeconds(20));
            using var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
            // The server re-creates its pipe between two clients, so allow a short wait.
            await pipe.ConnectAsync(1500, timeout.Token);
            var request = JsonSerializer.Serialize(
                new Request(type, 1, revision, Program.LocalState, configName, achievementId), ProtocolJson.Default.Request);
            await pipe.WriteAsync(Encoding.UTF8.GetBytes(request + "\n"), timeout.Token);
            await pipe.FlushAsync(timeout.Token);

            var response = JsonSerializer.Deserialize(await ReadLineAsync(pipe, timeout.Token), ProtocolJson.Default.Response);
            State = response?.Error is "unsupported-request" ? ConnectionState.AppOutdated : ConnectionState.Ok;
            return response is { Status: "ok" or "not-modified" } ? response : null;
        }
        catch (Exception error) when (error is IOException or TimeoutException or UnauthorizedAccessException or JsonException
            || (error is OperationCanceledException && !token.IsCancellationRequested))
        {
            if (State != ConnectionState.AppClosed) Program.Log($"{type}: {error.GetType().Name} {error.Message}");
            State = ConnectionState.AppClosed;
            return null;
        }
        finally { _gate.Release(); }
    }

    private static async Task<byte[]> ReadLineAsync(Stream stream, CancellationToken token)
    {
        using var result = new MemoryStream();
        var buffer = new byte[64 * 1024];
        while (true)
        {
            var count = await stream.ReadAsync(buffer, token);
            if (count == 0) break;
            var end = Array.IndexOf(buffer, (byte)'\n', 0, count);
            result.Write(buffer, 0, end < 0 ? count : end);
            if (end >= 0) break;
            if (result.Length > MaxResponseBytes) throw new IOException("Response too large");
        }
        return result.ToArray();
    }
}
