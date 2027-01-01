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
    protected override void OnLaunched(LaunchActivatedEventArgs e) => ShowFullScreen();

    private void ShowFullScreen()
    {
        if (_view is not null) { Window.Current.Activate(); _view.Reopen(); return; }
        ApplicationView.PreferredLaunchWindowingMode = ApplicationViewWindowingMode.FullScreen;
        Show(new Frame());
        var window = ApplicationView.GetForCurrentView();
        window.TryEnterFullScreenMode();
        _view!.SetFullScreen(true);
        _view.FullScreenRequested += Exit;
        Window.Current.VisibilityChanged += (_, e) => _view?.SetActive(e.Visible);
        _view.SetActive(true);
    }

    protected override void OnActivated(IActivatedEventArgs args)
    {
        if (args.Kind == ActivationKind.Protocol && args is not XboxGameBarWidgetActivatedEventArgs) { ShowFullScreen(); return; }
        if (args is not XboxGameBarWidgetActivatedEventArgs { IsLaunchActivation: true } activation) return;

        var frame = new Frame();
        _widget = new XboxGameBarWidget(activation, Window.Current.CoreWindow, frame);
        Show(frame);

        var dispatcher = Window.Current.Dispatcher;
        async void Run(Action action) =>
            await dispatcher.RunAsync(Windows.UI.Core.CoreDispatcherPriority.Normal, () => action());

        _widget.VisibleChanged += (_, _) => Run(() => _view?.SetActive(_widget?.Visible == true));
        _widget.RequestedOpacityChanged += (_, _) => Run(() => _view?.SetBackdropOpacity(_widget?.RequestedOpacity ?? 1));
        _view!.SetBackdropOpacity(_widget.RequestedOpacity);
        _view.SetActive(true);
        _view.FullScreenRequested += OpenFullScreen;
        Window.Current.Closed += (_, _) => { _view?.SetActive(false); _view = null; _widget = null; };
    }

    private async void OpenFullScreen()
    {
        if (_widget is not { } widget) return;
        try
        {
            if (!await widget.LaunchUriAsync(new Uri("achievements-dashboard:"))) Program.Log("Full screen: not opened");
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
