using System.Numerics;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Media.Audio;
using Windows.Media.Render;
using Windows.Storage;
using Windows.UI.Composition;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Hosting;
using Windows.UI.Xaml.Media.Imaging;

namespace AchievementsDashboard;

public enum Sound { Move, Change, Open, Back }
public enum SoundMode { All, Effects, Off }

/// <summary>Short interface sounds and quiet background music, mixed without pausing other programs.</summary>
public sealed class Sounds
{
    private const string Setting = "sounds", ModeSetting = "sound-mode";
    private const double MusicVolume = 0.26;
    private readonly Dictionary<Sound, AudioFileInputNode> _nodes = [];
    private AudioFileInputNode? _ambient;
    private AudioGraph? _graph;
    private bool _loading, _active, _music;
    private long _busyUntil;
    private int _fade;

    public SoundMode Mode { get; private set; } = ReadMode();

    private static SoundMode ReadMode()
    {
        var values = ApplicationData.Current.LocalSettings.Values;
        return values[ModeSetting] is int mode && Enum.IsDefined((SoundMode)mode) ? (SoundMode)mode
            : values[Setting] as bool? == false ? SoundMode.Off : SoundMode.All;
    }

    /// <summary>The widget is heard together with the game: only the full-screen page, which silences it, has music.</summary>
    public void AllowMusic() => _music = true;

    public void Toggle()
    {
        Mode = Mode switch { SoundMode.All when _music => SoundMode.Effects, SoundMode.Off => SoundMode.All, _ => SoundMode.Off };
        ApplicationData.Current.LocalSettings.Values[ModeSetting] = (int)Mode;
        SetActive(_active);
    }

    /// <summary>The audio device is used only while the dashboard is visible.</summary>
    public async void SetActive(bool active)
    {
        _active = active;
        if (_graph is { } current)
        {
            try
            {
                if (!active || Mode == SoundMode.Off) { await QuietAsync(); return; }
                current.Start();
                FadeMusic(Mode == SoundMode.All ? MusicVolume : 0, 1400);
            }
            catch (Exception error) { Forget(error); }
            return;
        }
        if (!active || Mode == SoundMode.Off || _loading) return;
        _loading = true;
        try
        {
            var created = await AudioGraph.CreateAsync(new AudioGraphSettings(AudioRenderCategory.Media));
            if (created.Status != AudioGraphCreationStatus.Success) { Program.Log("Sounds: " + created.Status); return; }
            var graph = created.Graph;
            var output = await graph.CreateDeviceOutputNodeAsync();
            if (output.Status != AudioDeviceNodeCreationStatus.Success) { Program.Log("Sounds: " + output.Status); graph.Dispose(); return; }
            async Task<AudioFileInputNode?> LoadAsync(string name)
            {
                var file = await StorageFile.GetFileFromApplicationUriAsync(new Uri($"ms-appx:///Assets/Sounds/{name}.wav"));
                var input = await graph.CreateFileInputNodeAsync(file);
                if (input.Status != AudioFileNodeCreationStatus.Success) return null;
                input.FileInputNode.Stop();
                input.FileInputNode.AddOutgoingConnection(output.DeviceOutputNode);
                return input.FileInputNode;
            }
            foreach (var sound in Enum.GetValues<Sound>())
                if (await LoadAsync(sound.ToString().ToLowerInvariant()) is { } node) _nodes[sound] = node;
            if (_music && await LoadAsync("ambient") is { } ambient)
            {
                ambient.LoopCount = null; // Without end.
                ambient.OutgoingGain = 0;
                // Not always the same first notes: the page is often opened for a few seconds.
                ambient.Seek(TimeSpan.FromSeconds(Random.Shared.Next((int)ambient.Duration.TotalSeconds)));
                ambient.Start();
                _ambient = ambient;
            }
            // For example the headphones were unplugged: build everything again next time.
            graph.UnrecoverableErrorOccurred += (_, _) => Forget(null);
            _graph = graph;
            if (!_active || Mode == SoundMode.Off) return;
            graph.Start();
            FadeMusic(Mode == SoundMode.All ? MusicVolume : 0, 1400);
        }
        catch (Exception error) { Program.Log("Sounds: " + error.Message); }
        finally { _loading = false; }
    }

    /// <summary>Lets the last sound end and the music fade: stopping at once is heard as a click, and the rest
    /// of the sound would come out the next time.</summary>
    public async Task QuietAsync()
    {
        if (_graph is not { } graph) return;
        var fade = FadeMusic(0, 250);
        await Task.Delay((int)Math.Clamp(_busyUntil - Environment.TickCount64, 280, 600));
        if (fade != _fade || graph != _graph) return; // Shown again meanwhile.
        try
        {
            graph.Stop();
            foreach (var node in _nodes.Values) { node.Stop(); node.Reset(); }
        }
        catch (Exception error) { Forget(error); }
    }

    // Away from the interface thread, which is busy exactly when a page appears.
    private int FadeMusic(double target, int milliseconds)
    {
        var fade = ++_fade;
        if (_ambient is not { } ambient) return fade;
        _ = Task.Run(async () =>
        {
            try
            {
                var (from, start) = (ambient.OutgoingGain, Environment.TickCount64);
                for (var done = 0.0; done < 1 && fade == Volatile.Read(ref _fade);)
                {
                    await Task.Delay(10);
                    done = Math.Min(1, (Environment.TickCount64 - start) / (double)milliseconds);
                    ambient.OutgoingGain = from + (target - from) * done * done * (3 - 2 * done);
                }
            }
            catch (Exception) { /* The device is gone. */ }
        });
        return fade;
    }

    private void Forget(Exception? error)
    {
        if (error is not null) Program.Log("Sounds: " + error.Message);
        _graph = null;
        _ambient = null;
        _nodes.Clear();
    }

    public void Play(Sound sound)
    {
        if (Mode == SoundMode.Off) return;
        if (_graph is null) { SetActive(_active); return; }
        try
        {
            if (!_nodes.TryGetValue(sound, out var node)) return;
            node.Stop();
            node.Reset();
            node.Start();
            _busyUntil = Environment.TickCount64 + (long)node.Duration.TotalMilliseconds + 60;
        }
        catch (Exception error) { Forget(error); }
    }
}

/// <summary>Entrance movement. Nothing moves when animations are turned off in Windows.</summary>
public static class Motion
{
    private static readonly UISettings Settings = new();

    public static bool Enabled => Settings.AnimationsEnabled;

    public static void Enter(UIElement element, float x, float y, int milliseconds = 320, int delay = 0, float scale = 1)
    {
        if (!Enabled) return;
        try { Animate(element, x, y, milliseconds, delay, scale); }
        catch (Exception error) { Program.Log("Animation: " + error.Message); } // Only decoration.
    }

    /// <summary>The page disappears gently before its window closes.</summary>
    public static void Leave(UIElement element, int milliseconds)
    {
        if (!Enabled) return;
        try
        {
            var visual = ElementCompositionPreview.GetElementVisual(element);
            var fade = visual.Compositor.CreateScalarKeyFrameAnimation();
            fade.InsertKeyFrame(1, 0);
            fade.Duration = TimeSpan.FromMilliseconds(milliseconds);
            visual.StartAnimation("Opacity", fade);
        }
        catch (Exception error) { Program.Log("Animation: " + error.Message); }
    }

    private static void Animate(UIElement element, float x, float y, int milliseconds, int delay, float scale)
    {
        ElementCompositionPreview.SetIsTranslationEnabled(element, true);
        var visual = ElementCompositionPreview.GetElementVisual(element);
        var easing = visual.Compositor.CreateCubicBezierEasingFunction(new Vector2(0.16f, 1), new Vector2(0.3f, 1));

        var move = visual.Compositor.CreateVector3KeyFrameAnimation();
        move.InsertKeyFrame(0, new Vector3(x, y, 0));
        move.InsertKeyFrame(1, Vector3.Zero, easing);
        Start("Translation", move);
        var fade = visual.Compositor.CreateScalarKeyFrameAnimation();
        fade.InsertKeyFrame(0, 0);
        fade.InsertKeyFrame(1, 1, easing);
        Start("Opacity", fade);
        if (scale == 1) return;
        visual.CenterPoint = new Vector3(element.ActualSize / 2, 0);
        var grow = visual.Compositor.CreateVector3KeyFrameAnimation();
        grow.InsertKeyFrame(0, new Vector3(scale, scale, 1));
        grow.InsertKeyFrame(1, Vector3.One, easing);
        Start("Scale", grow);

        void Start(string property, KeyFrameAnimation animation)
        {
            animation.Duration = TimeSpan.FromMilliseconds(milliseconds);
            animation.DelayTime = TimeSpan.FromMilliseconds(delay);
            animation.DelayBehavior = AnimationDelayBehavior.SetInitialValueBeforeDelay;
            visual.StartAnimation(property, animation);
        }
    }
}

/// <summary>
/// Grey copies of trophy images. Many games ship one image for both states, so the
/// dashboard draws the locked look itself and it is the same in every game.
/// </summary>
public static class GreyImages
{
    private static readonly Dictionary<string, Task<WriteableBitmap?>> Cache = [];

    public static Task<WriteableBitmap?> GetAsync(string uri, int pixels)
    {
        var key = $"{pixels}|{uri}";
        if (Cache.TryGetValue(key, out var known)) return known;
        if (Cache.Count > 600) Cache.Clear();
        return Cache[key] = LoadAsync(uri, pixels);
    }

    private static async Task<WriteableBitmap?> LoadAsync(string uri, int size)
    {
        try
        {
            var file = await StorageFile.GetFileFromApplicationUriAsync(new Uri(uri));
            using var stream = await file.OpenReadAsync();
            var decoder = await BitmapDecoder.CreateAsync(stream);
            var ratio = Math.Min(1, (double)size / Math.Max(1, Math.Min(decoder.PixelWidth, decoder.PixelHeight)));
            uint width = Math.Max(1, (uint)(decoder.PixelWidth * ratio)), height = Math.Max(1, (uint)(decoder.PixelHeight * ratio));
            var data = await decoder.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied,
                new BitmapTransform { ScaledWidth = width, ScaledHeight = height, InterpolationMode = BitmapInterpolationMode.Fant },
                ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage);
            var pixels = data.DetachPixelData();
            for (var index = 0; index + 3 < pixels.Length; index += 4)
                pixels[index] = pixels[index + 1] = pixels[index + 2] =
                    (byte)((pixels[index] * 29 + pixels[index + 1] * 150 + pixels[index + 2] * 77) >> 8);
            var bitmap = new WriteableBitmap((int)width, (int)height);
            pixels.CopyTo(bitmap.PixelBuffer);
            bitmap.Invalidate();
            return bitmap;
        }
        catch (Exception error) { Program.Log("Image: " + error.Message); return null; }
    }
}
