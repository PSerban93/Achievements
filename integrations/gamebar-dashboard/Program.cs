using Microsoft.Gaming.XboxGameBar;
using Windows.ApplicationModel.Activation;
using Windows.Storage;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;

namespace AchievementsDashboard;

public static class Program
{
    [MTAThread]
    private static void Main() => Application.Start(_ => new App());

    public static string LocalState => ApplicationData.Current.LocalFolder.Path;

    public static void Log(string message)
    {
        try
        {
            var file = new FileInfo(Path.Combine(LocalState, "widget.log"));
            if (file.Exists && file.Length > 256 * 1024) file.Delete();
            File.AppendAllText(file.FullName, $"{DateTime.Now:O} {message}{Environment.NewLine}");
        }
        catch (Exception) { /* Logging must never break the widget. */ }
    }
}

public sealed partial class App : Application
{
    private XboxGameBarWidget? _widget;
    private DashboardView? _view;

    public App()
    {
        RequestedTheme = ApplicationTheme.Dark;
        // The dashboard is navigated with a controller, never with an emulated pointer.
        RequiresPointerMode = ApplicationRequiresPointerMode.WhenRequested;
        FocusVisualKind = FocusVisualKind.HighVisibility;
        UnhandledException += (_, e) => Program.Log("Unhandled: " + e.Exception);
    }

    // The full-screen page is a second app in the same package: Game Bar keeps every widget
    // smaller than the screen. It opens from the widget or from the Start menu.
    protected override void OnLaunched(LaunchActivatedEventArgs e) => ShowFullScreen(null);

    private void ShowFullScreen(Uri? address)
    {
        var values = address?.Query.Length > 1 ? new Windows.Foundation.WwwFormUrlDecoder(address.Query) : null;
        string Value(string name) => values?.FirstOrDefault(entry => entry.Name == name)?.Value ?? "";
        var place = Value("game").Length > 0 ? new Place(Value("game"), Value("trophy")) : null;
        var fromNotification = Value("from") == "notification";
        if (_view is not null)
        {
            Window.Current.Activate();
            _view.Reopen();
            if (place is not null) _view.GoTo(place, fromNotification);
            return;
        }
        ApplicationView.PreferredLaunchWindowingMode = ApplicationViewWindowingMode.FullScreen;
        Show(new Frame());
        var window = ApplicationView.GetForCurrentView();
        window.TryEnterFullScreenMode();
        _view!.SetFullScreen(true);
        _view.FullScreenRequested += ReturnToWidget;
        _view.CloseRequested += async () => { if (_view is { } view && Leaving()) { await view.LeaveAsync(); Exit(); } };
        if (place is not null) _view.GoTo(place, fromNotification);
        Window.Current.VisibilityChanged += (_, e) => _view?.SetActive(e.Visible);
        _view.SetActive(true);
    }

    protected override void OnActivated(IActivatedEventArgs args)
    {
        if (args.Kind == ActivationKind.Protocol && args is not XboxGameBarWidgetActivatedEventArgs) { ShowFullScreen((args as ProtocolActivatedEventArgs)?.Uri); return; }
        if (args is not XboxGameBarWidgetActivatedEventArgs { IsLaunchActivation: true } activation) return;

        var frame = new Frame();
        _widget = new XboxGameBarWidget(activation, Window.Current.CoreWindow, frame);
        Show(frame);

        var dispatcher = Window.Current.Dispatcher;
        async void Run(Action action) =>
            await dispatcher.RunAsync(Windows.UI.Core.CoreDispatcherPriority.Normal, () => action());

        void Opened()
        {
            var returning = TakeReturning();
            _view?.Shown(returning);
            if (returning) SelectWidget();
        }
        // "Visible" can stay false while Game Bar is open: its display mode is reliable.
        bool IsOpen() => _widget?.GameBarDisplayMode == XboxGameBarDisplayMode.Foreground;
        _widget.VisibleChanged += (_, _) => Run(() => _view?.SetActive(_widget?.Visible == true || IsOpen()));
        _widget.GameBarDisplayModeChanged += (_, _) => Run(() =>
        {
            _view?.SetActive(_widget?.Visible == true || IsOpen());
            if (IsOpen()) Opened();
        });
        _widget.RequestedOpacityChanged += (_, _) => Run(() => _view?.SetBackdropOpacity(_widget?.RequestedOpacity ?? 1));
        _view!.SetBackdropOpacity(_widget.RequestedOpacity);
        _view.SetActive(true);
        _view.FullScreenRequested += () => OpenFullScreen(_view?.CurrentPlace, false);
        _view.NotificationOpened += place => OpenFullScreen(place, true);
        if (IsOpen()) Opened();
        Window.Current.Closed += (_, _) => { _view?.SetActive(false); _view = null; _widget = null; };
    }

    private static Uri WidgetAddress =>
        new($"ms-gamebar:activate/{Windows.ApplicationModel.Package.Current.Id.FamilyName}_App_AchievementsDashboard");

    // With a controller Game Bar shows one widget at a time and always opens on its Home tab.
    private async void SelectWidget()
    {
        if (_widget is not { } widget) return;
        try
        {
            // A request made while Game Bar is still opening can be lost: repeat it until the widget shows.
            for (var attempt = 0; attempt < 8 && widget.GameBarDisplayMode == XboxGameBarDisplayMode.Foreground; attempt++)
            {
                await widget.LaunchUriAsync(WidgetAddress);
                await Task.Delay(250);
                if (widget.Visible) return;
            }
            Program.Log("Game Bar tab: not selected");
        }
        catch (Exception error) { Program.Log("Game Bar tab: " + error.Message); }
    }

    // Left by the full-screen page for the widget: both share the package's settings.
    private static bool TakeReturning()
    {
        var values = ApplicationData.Current.LocalSettings.Values;
        var since = values["returningSince"] as long?;
        values.Remove("returningSince");
        return since is { } time && DateTimeOffset.UtcNow.ToUnixTimeSeconds() - time is >= 0 and < 15;
    }

    private bool _leaving;
    private bool Leaving() => !_leaving && (_leaving = true);

    // Achievements opens Game Bar once this page is gone.
    private async void ReturnToWidget()
    {
        if (!Leaving()) return;
        try
        {
            var leaving = _view!.LeaveAsync();
            ApplicationData.Current.LocalSettings.Values["returningSince"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (await _view.ReturnToWidgetAsync()) { await leaving; Exit(); return; }
            await leaving;
            if (!await Windows.System.Launcher.LaunchUriAsync(WidgetAddress)) Program.Log("Game Bar: not opened");
        }
        catch (Exception error) { Program.Log("Game Bar: " + error.Message); }
        Exit();
    }

    private async void OpenFullScreen(Place? place, bool fromNotification)
    {
        if (_widget is not { } widget) return;
        try
        {
            if (!await widget.LaunchUriAsync(new Uri("achievements-dashboard:open" + (place is null ? "" :
                $"?game={Uri.EscapeDataString(place.ConfigName)}&trophy={Uri.EscapeDataString(place.TrophyId)}{(fromNotification ? "&from=notification" : "")}")))) { Program.Log("Full screen: not opened"); return; }
            // Game Bar closes by itself, except when it was still opening.
            await Task.Delay(600);
            if (widget.GameBarDisplayMode == XboxGameBarDisplayMode.Foreground && _view is { } view) await view.CloseGameBarAsync();
        }
        catch (Exception error) { Program.Log("Full screen: " + error.Message); }
    }

    private void Show(Frame frame)
    {
        // Without generated startup code, "await" needs this to come back to the interface thread.
        SynchronizationContext.SetSynchronizationContext(
            new Windows.System.DispatcherQueueSynchronizationContext(Windows.System.DispatcherQueue.GetForCurrentThread()));
        _view = new DashboardView();
        frame.Content = _view;
        Window.Current.Content = frame;
        Window.Current.Activate();
    }
}
