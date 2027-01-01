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

/// <summary>Short interface sounds, mixed with the game's audio without pausing or lowering it.</summary>
public sealed class Sounds
{
    private const string Setting = "sounds";
    private readonly Dictionary<Sound, AudioFileInputNode> _nodes = [];
    private AudioGraph? _graph;
    private bool _loading, _active;

    public bool Enabled { get; private set; } = ApplicationData.Current.LocalSettings.Values[Setting] as bool? ?? true;

    public void Toggle()
    {
        Enabled = !Enabled;
        ApplicationData.Current.LocalSettings.Values[Setting] = Enabled;
        SetActive(_active);
    }

    /// <summary>The audio device is used only while the dashboard is visible.</summary>
    public async void SetActive(bool active)
    {
        _active = active;
        if (_graph is not null) { if (active && Enabled) _graph.Start(); else _graph.Stop(); return; }
        if (!active || !Enabled || _loading) return;
        _loading = true;
        try
        {
            var created = await AudioGraph.CreateAsync(new AudioGraphSettings(AudioRenderCategory.Media)
                { QuantumSizeSelectionMode = QuantumSizeSelectionMode.LowestLatency });
            if (created.Status != AudioGraphCreationStatus.Success) { Program.Log("Sounds: " + created.Status); return; }
            var graph = created.Graph;
            var output = await graph.CreateDeviceOutputNodeAsync();
            if (output.Status != AudioDeviceNodeCreationStatus.Success) { Program.Log("Sounds: " + output.Status); graph.Dispose(); return; }
            foreach (var sound in Enum.GetValues<Sound>())
            {
                var file = await StorageFile.GetFileFromApplicationUriAsync(new Uri($"ms-appx:///Assets/Sounds/{sound.ToString().ToLowerInvariant()}.wav"));
                var input = await graph.CreateFileInputNodeAsync(file);
                if (input.Status != AudioFileNodeCreationStatus.Success) continue;
                input.FileInputNode.Stop();
                input.FileInputNode.AddOutgoingConnection(output.DeviceOutputNode);
                _nodes[sound] = input.FileInputNode;
            }
            // For example the headphones were unplugged: build everything again next time.
            graph.UnrecoverableErrorOccurred += (_, _) => { _graph = null; _nodes.Clear(); };
            _graph = graph;
            if (_active && Enabled) graph.Start();
        }
        catch (Exception error) { Program.Log("Sounds: " + error.Message); }
        finally { _loading = false; }
    }

    public void Play(Sound sound)
    {
        if (!Enabled) return;
        if (_graph is null) { SetActive(_active); return; }
        try
        {
            if (!_nodes.TryGetValue(sound, out var node)) return;
            node.Stop();
            node.Reset();
            node.Start();
        }
        catch (Exception error) { Program.Log("Sounds: " + error.Message); _graph = null; _nodes.Clear(); }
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
