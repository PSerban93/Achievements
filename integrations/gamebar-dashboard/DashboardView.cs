using System.Numerics;
using Windows.Foundation;
using Windows.System;
using Windows.UI;
using Windows.UI.Text;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Input;
using Windows.UI.Xaml.Markup;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Media.Imaging;

namespace AchievementsDashboard;

/// <summary>Library → trophies of a game → trophy details, driven by a controller, keyboard or mouse.</summary>
public sealed partial class DashboardView : UserControl
{
    private const string CupPath = "M6,3 H18 V5 H21 V8 A4,4 0 0 1 17,12 A5,5 0 0 1 13,15 V18 H16 V21 H8 V18 H11 V15 A5,5 0 0 1 7,12 A4,4 0 0 1 3,8 V5 H6 Z";
    private const string TickGlyph = "\uE73E", LockGlyph = "\uE72E";
    private const uint EarnedColor = 0xFF4ADE9B;
    private static readonly string[] Grades = ["platinum", "gold", "silver", "bronze"];
    private static readonly string[] FilterKeys = ["all", "earned", "locked"];
    private static readonly string[] SortKeys = ["sort-default", "sort-recent", "sort-rarity", "sort-grade", "sort-progress"];
    private static readonly Dictionary<string, Color> GradeColors = new()
    {
        ["platinum"] = Color.FromArgb(255, 176, 208, 245), ["gold"] = Color.FromArgb(255, 236, 190, 78),
        ["silver"] = Color.FromArgb(255, 199, 206, 219), ["bronze"] = Color.FromArgb(255, 205, 132, 82),
    };

    private readonly AchievementsClient _client = new();
    private readonly DispatcherTimer _poll = new() { Interval = TimeSpan.FromSeconds(2) };
    private readonly DispatcherTimer _preview = new() { Interval = TimeSpan.FromMilliseconds(260) };
    private readonly Dictionary<string, (string Revision, Game Game)> _games = [];
    private readonly HashSet<string> _revealed = [];
    private readonly Grid _root;

    private CancellationTokenSource? _session;
    private bool _refreshing;
    private Strings _text = new(null);
    private string _libraryRevision = "";
    private Library? _library;
    private List<GameSummary> _tiles = [];
    private GameSummary? _focusedGame;
    private string? _openGame;
    private List<Trophy> _rows = [];
    private int _filter, _sort, _detail = -1;
    private string? _heroUri;

    private readonly Sounds _sounds = new();
    private readonly DispatcherTimer _rescale = new() { Interval = TimeSpan.FromMilliseconds(250) };
    private double _scale = 1;
    private bool _moved, _entering, _fullScreen;
    private DateTime _enterUntil;

    /// <summary>Raised to open the full-screen page from the widget, and to close it.</summary>
    /// <summary>R3: from the widget to full screen and back.</summary>
    public event Action? FullScreenRequested;
    public event Action? CloseRequested;
    public event Action<Place>? NotificationOpened;
    private Place? _target;
    private bool _fromNotification;

    public DashboardView()
    {
        using var stream = typeof(DashboardView).Assembly.GetManifestResourceStream("Dashboard.xaml.xml")!;
        using var reader = new StreamReader(stream);
        _root = (Grid)XamlReader.Load(reader.ReadToEnd());
        // Like on a television, a bigger window shows the same page larger instead of more small rows.
        Content = new Viewbox { Child = _root };

        var games = Find<ListView>("Games");
        games.ContainerContentChanging += OnGameTile;
        games.ItemClick += (_, e) => OpenGame(_tiles[int.Parse((string)e.ClickedItem)].ConfigName);
        games.GotFocus += (_, e) => OnTileFocus(e.OriginalSource, true);
        games.LostFocus += (_, e) => OnTileFocus(e.OriginalSource, false);

        var trophies = Find<ListView>("Trophies");
        trophies.ContainerContentChanging += OnTrophyRow;
        trophies.ItemClick += (_, e) => OpenDetail(int.Parse((string)e.ClickedItem));
        trophies.GotFocus += (_, e) => OnRowFocus(e.OriginalSource, true);
        trophies.LostFocus += (_, e) => OnRowFocus(e.OriginalSource, false);

        Find<Grid>("Detail").Tapped += (_, e) => { if (e.OriginalSource is Grid) CloseDetail(); };
        Find<Border>("DetailCard").Tapped += (_, _) => Reveal();
        IsTabStop = true;
        UseSystemFocusVisuals = false;
        PreviewKeyDown += (_, e) => e.Handled = OnKey(e.OriginalKey, e.KeyStatus.WasKeyDown);
        Window.Current.CoreWindow.KeyDown += (_, e) =>
        {
            // Without a focused element XAML drops every button, so the page would look frozen.
            if (HasFocus()) return;
            RestoreFocus();
            e.Handled = OnKey(e.VirtualKey, e.KeyStatus.WasKeyDown);
        };
        Window.Current.CoreWindow.KeyUp += (_, e) => _openerReleased |= e.VirtualKey is VirtualKey.GamepadRightThumbstickButton or VirtualKey.F11;
        Window.Current.Activated += (_, e) =>
        {
            if (e.WindowActivationState != Windows.UI.Core.CoreWindowActivationState.Deactivated && !HasFocus()) RestoreFocus();
        };
        SizeChanged += (_, e) => Arrange(e.NewSize);
        _rescale.Tick += (_, _) => { _rescale.Stop(); if (_library is not null) { ShowLibrary(); ShowGame(); } };
        _poll.Tick += async (_, _) => await RefreshAsync();
        _preview.Tick += async (_, _) => { _preview.Stop(); await PreviewAsync(); };
        Localize();
        ShowMessage("loading", null, true);
    }

    // ---- Lifetime ------------------------------------------------------------------------------

    /// <summary>Only a visible dashboard asks Achievements for data.</summary>
    public async void SetActive(bool active)
    {
        if (active == (_session is not null)) return;
        if (!active)
        {
            _poll.Stop();
            _preview.Stop();
            _sounds.SetActive(false);
            _session!.Cancel();
            _session = null;
            return;
        }
        _session = new CancellationTokenSource();
        _buttonsFrom = Environment.TickCount64;
        _openerReleased = false;
        _poll.Start();
        _sounds.SetActive(true);
        await RefreshAsync();
    }

    public Place? CurrentPlace => _openGame is null ? null : new(_openGame, _rows.ElementAtOrDefault(_detail)?.Id ?? "");

    /// <summary>Game Bar has opened: Achievements may have a page to show, such as the trophy just earned.</summary>
    public async void Shown(bool returning)
    {
        using var timeout = new CancellationTokenSource(3000);
        try
        {
            if (await _client.WidgetShownAsync(timeout.Token) is not { } response) return;
            if (response.Open is not { } open)
            {
                // The full-screen page was on the list of games, which this widget may have left.
                if (returning && _openGame is not null) { HideDetail(); CloseGame(silent: true); }
                return;
            }
            if (open.FullScreen) NotificationOpened?.Invoke(open);
            else GoTo(open, false);
        }
        catch (OperationCanceledException) { /* Too late to be useful. */ }
    }

    public async Task CloseGameBarAsync()
    {
        using var timeout = new CancellationTokenSource(1500);
        try { await _client.CloseGameBarAsync(timeout.Token); }
        catch (OperationCanceledException) { /* The user can still close it. */ }
    }

    public async Task<bool> ReturnToWidgetAsync()
    {
        using var timeout = new CancellationTokenSource(1000);
        try { return await _client.ReturnToWidgetAsync(CurrentPlace, timeout.Token) is not null; }
        catch (OperationCanceledException) { return false; }
    }

    /// <summary>After a notification, B on the trophy goes straight back to the game.</summary>
    public void GoTo(Place place, bool fromNotification)
    {
        _target = place;
        _fromNotification = fromNotification;
        if (_library is not null) ShowTarget();
    }

    private void ShowTarget()
    {
        if (_target is not { } target) return;
        if (!_tiles.Any(game => game.ConfigName == target.ConfigName)) { _target = null; _fromNotification = false; return; }
        if (_openGame != target.ConfigName)
        {
            HideDetail();
            OpenGame(target.ConfigName, silent: true);
            return;
        }
        if (target.TrophyId.Length > 0) _filter = 0;
        ShowGame();
        if (_session is { } session && _fromNotification) _ = ReloadAsync(target.ConfigName, session.Token);
    }

    // The saved list may be older than the trophy.
    private async Task ReloadAsync(string configName, CancellationToken token)
    {
        try { await LoadGameAsync(configName, token); } catch (OperationCanceledException) { /* Hidden while waiting. */ }
    }

    private void HideDetail()
    {
        _detail = -1;
        Find<Grid>("Detail").Opacity = 0;
        Find<Grid>("Detail").Visibility = Visibility.Collapsed;
    }

    /// <summary>The user opened the page again while it was still behind the game.</summary>
    public async void Reopen()
    {
        _openedAt = _buttonsFrom = Environment.TickCount64;
        _openerReleased = false;
        _pressed.Clear();
        if (_session is null) SetActive(true);
        else await RefreshAsync();
    }

    public void SetFullScreen(bool value)
    {
        if (value == _fullScreen) return;
        _fullScreen = value;
        if (value) _sounds.AllowMusic();
        ShowHints();
    }

    /// <summary>Called before the window closes, so that neither the picture nor the sound is cut.</summary>
    public async Task LeaveAsync()
    {
        Motion.Leave(this, 220);
        await Task.WhenAll(_sounds.QuietAsync(), Task.Delay(Motion.Enabled ? 220 : 0));
    }

    public void SetBackdropOpacity(double opacity) => Find<Grid>("Backdrop").Opacity = opacity;

    private async Task RefreshAsync()
    {
        if (_refreshing || _session is not { } session) return;
        _refreshing = true;
        try
        {
            if (_fullScreen)
            {
                var opened = Environment.TickCount64 - _openedAt < 5000;
                if (await _client.ShowOverlayAsync(opened, session.Token) is not null) _openedAt = long.MinValue / 2;
            }
            var response = await _client.GetLibraryAsync(_libraryRevision, session.Token);
            if (response?.Library is { } library)
            {
                _libraryRevision = response.Revision ?? "";
                if (library.Language != _library?.Language) { _text = new Strings(library.Language); Localize(); }
                _library = library;
                ShowLibrary();
                ShowTarget();
            }
            if (response is not null && _openGame is { } open) await LoadGameAsync(open, session.Token);
            UpdateConnection();
        }
        catch (OperationCanceledException) { /* Hidden while waiting. */ }
        catch (Exception error) { Program.Log("Refresh: " + error); }
        finally { _refreshing = false; }
    }

    private async Task<Game?> LoadGameAsync(string configName, CancellationToken token)
    {
        var known = _games.TryGetValue(configName, out var cached) ? cached.Revision : "";
        var response = await _client.GetGameAsync(configName, known, token);
        if (response?.Game is not { } game) return known.Length > 0 ? cached.Game : null;
        _games[configName] = (response.Revision ?? "", game);
        if (_openGame == configName) ShowGame();
        return game;
    }

    private void UpdateConnection()
    {
        var lost = _client.State != ConnectionState.Ok;
        Find<TextBlock>("Status").Text = lost && _library is not null ? _text["offline"] : "";
        if (_library is null)
        {
            if (_client.State == ConnectionState.AppOutdated) ShowMessage("outdated", "outdated-text", false);
            else if (lost) ShowMessage("closed", "closed-text", true);
        }
        else if (_library.Games.Count == 0) ShowMessage("no-games", "no-games-text", false);
        else Find<StackPanel>("Message").Visibility = Visibility.Collapsed;
    }

    private void ShowMessage(string title, string? text, bool busy)
    {
        Find<StackPanel>("Message").Visibility = Visibility.Visible;
        Find<ProgressRing>("Busy").IsActive = busy;
        Find<TextBlock>("MessageTitle").Text = _text[title];
        Find<TextBlock>("MessageText").Text = text is null ? "" : _text[text];
    }

    // ---- Library -------------------------------------------------------------------------------

    private void ShowLibrary()
    {
        var games = _library!.Games;
        var current = games.Find(game => game.ConfigName == _library.ActiveConfigName);
        _tiles = current is null ? games : [current, .. games.Where(game => game != current)];
        Find<TextBlock>("HomeTotals").Text = _text.Format("totals", games.Sum(game => game.Unlocked).ToString("N0", _text.Culture),
            games.Count, games.Count(game => game.Unlocked == game.Total));

        var index = Math.Max(0, _tiles.FindIndex(game => game.ConfigName == _focusedGame?.ConfigName));
        _focusedGame = _tiles.ElementAtOrDefault(index);
        _entering |= !Find<ListView>("Games").Items.Any();
        Fill(Find<ListView>("Games"), _tiles.Count, index, _openGame is null);
        ShowFocusedGame();
        _preview.Start();
    }

    private void OnGameTile(ListViewBase sender, ContainerContentChangingEventArgs args)
    {
        if (args.InRecycleQueue || args.ItemIndex >= _tiles.Count) return;
        var game = _tiles[args.ItemIndex];
        var tile = (FrameworkElement)args.ItemContainer.ContentTemplateRoot;
        Get<TextBlock>(tile, "Fallback").Text = game.CoverUri is null ? game.Name : "";
        Get<ImageBrush>(tile, "Cover").ImageSource = Picture(game.CoverUri, 220);
        Get<TextBlock>(tile, "Percent").Text = $"{game.Percent}%";
        Get<Border>(tile, "Bar").Width = 118 * game.Percent / 100.0;
        Get<TextBlock>(tile, "BadgeText").Text = _text["current"];
        Get<Border>(tile, "Badge").Visibility = game.ConfigName == _library?.ActiveConfigName ? Visibility.Visible : Visibility.Collapsed;
        Windows.UI.Xaml.Automation.AutomationProperties.SetName(args.ItemContainer, $"{game.Name}, {game.Percent}%");
        StyleTile(tile, false);
        // The focused game slides to the start of the strip.
        Prepare(args.ItemContainer, new BringIntoViewOptions { HorizontalAlignmentRatio = 0, HorizontalOffset = 18 });
        EnterItem(args.ItemContainer, args.ItemIndex, 60, 0);
        args.Handled = true;
    }

    private static void StyleTile(FrameworkElement tile, bool focused)
    {
        Get<Border>(tile, "Ring").Opacity = focused ? 1 : 0;
        if (Motion.Enabled) tile.ScaleTransition ??= new Vector3Transition { Duration = TimeSpan.FromMilliseconds(220) };
        tile.CenterPoint = new Vector3(75, 102, 0);
        tile.Scale = focused ? new Vector3(1.1f, 1.1f, 1) : Vector3.One;
    }

    private void OnTileFocus(object source, bool focused)
    {
        if (source is not ListViewItem { ContentTemplateRoot: FrameworkElement tile } item) return;
        StyleTile(tile, focused);
        var index = Find<ListView>("Games").IndexFromContainer(item);
        if (!focused || index < 0 || index >= _tiles.Count) return;
        var changed = _focusedGame != _tiles[index];
        _focusedGame = _tiles[index];
        ShowFocusedGame();
        PlayMove();
        if (changed) Motion.Enter(Find<StackPanel>("FocusPanel"), 28, 0, 380);
        _preview.Stop();
        _preview.Start();
    }

    private void ShowFocusedGame()
    {
        if (_focusedGame is not { } game) return;
        Find<TextBlock>("FocusName").Text = game.Name;
        Find<TextBlock>("FocusInfo").Text = Info(game.Platform, game.PlaytimeMs, game.LastActivityMs);
        Find<Border>("FocusBar").Width = 320 * game.Percent / 100.0;
        Find<TextBlock>("FocusProgress").Text = $"{game.Percent}%   ·   {_text.Format("of", game.Unlocked, game.Total)}";
        var known = _games.TryGetValue(game.ConfigName, out var cached);
        ShowGrades(Find<StackPanel>("FocusGrades"), known ? cached.Game : null, 22);
        if (known && _openGame is null) ShowHero(cached.Game.HeroUri);
    }

    private async Task PreviewAsync()
    {
        if (_session is not { } session || _openGame is not null || _focusedGame is not { } game) return;
        try
        {
            if (!_games.ContainsKey(game.ConfigName)) await LoadGameAsync(game.ConfigName, session.Token);
            if (_focusedGame?.ConfigName == game.ConfigName) ShowFocusedGame();
        }
        catch (OperationCanceledException) { /* Hidden while waiting. */ }
    }

    private string Info(string platform, double playtimeMs, double lastActivityMs)
    {
        var parts = new List<string> { platform };
        var played = TimeSpan.FromMilliseconds(playtimeMs);
        if (played.TotalMinutes >= 1) parts.Add(_text.Format("played", (int)played.TotalHours, played.Minutes));
        if (lastActivityMs > 0) parts.Add(_text.Format("last", _text.Date(lastActivityMs, "d MMM yyyy")));
        return string.Join("   ·   ", parts.Where(part => part.Length > 0));
    }

    private void ShowGrades(StackPanel panel, Game? game, double iconSize)
    {
        panel.Children.Clear();
        foreach (var grade in Grades)
        {
            var all = game?.Achievements.Where(trophy => trophy.Grade == grade).ToList();
            if (all is { Count: 0 }) continue;
            var cell = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
            cell.Children.Add(Cup(grade, iconSize));
            cell.Children.Add(new TextBlock
            {
                Text = all is null ? "–" : all.Count(trophy => trophy.Unlocked).ToString(_text.Culture),
                FontSize = 16, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center,
            });
            panel.Children.Add(cell);
        }
    }

    // ---- Trophies of a game --------------------------------------------------------------------

    private async void OpenGame(string configName, bool silent = false)
    {
        if (!silent) _sounds.Play(Sound.Open);
        _openGame = configName;
        _entering = true;
        _filter = _sort = 0;
        _rows = [];
        Find<ListView>("Trophies").ItemsSource = null;
        Find<Grid>("Home").Visibility = Visibility.Collapsed;
        Find<Grid>("GamePage").Visibility = Visibility.Visible;
        ShowSummary();
        ShowHints();
        Motion.Enter(Find<ScrollViewer>("SidePanel"), -50, 0, 420);
        Motion.Enter(Find<Grid>("ListPanel"), 50, 0, 420);
        if (_games.ContainsKey(configName)) ShowGame();
        if (_session is not { } session) return;
        try { await LoadGameAsync(configName, session.Token); UpdateConnection(); }
        catch (OperationCanceledException) { /* Hidden while waiting. */ }
    }

    private void CloseGame(bool silent = false)
    {
        if (!silent) _sounds.Play(Sound.Back);
        var configName = _openGame;
        _openGame = null;
        Find<Grid>("GamePage").Visibility = Visibility.Collapsed;
        Find<Grid>("Home").Visibility = Visibility.Visible;
        ShowHints();
        Motion.Enter(Find<Grid>("Home"), 0, 0, 420, scale: 1.03f);
        ShowFocusedGame();
        FocusItem(Find<ListView>("Games"), Math.Max(0, _tiles.FindIndex(game => game.ConfigName == configName)));
    }

    private void ShowSummary()
    {
        var summary = _tiles.Find(game => game.ConfigName == _openGame);
        var game = _openGame is not null && _games.TryGetValue(_openGame, out var cached) ? cached.Game : null;
        var (unlocked, total) = game is not null ? (game.Unlocked, game.Total) : (summary?.Unlocked ?? 0, summary?.Total ?? 0);
        var percent = total > 0 ? unlocked * 100 / total : 0;
        Find<TextBlock>("GameName").Text = Find<TextBlock>("NarrowTitle").Text = game?.Name ?? summary?.Name ?? "";
        Find<TextBlock>("GameInfo").Text = Info(game?.Platform ?? summary?.Platform ?? "", game?.PlaytimeMs ?? 0, summary?.LastActivityMs ?? 0)
            .Replace("   ·   ", "\n");
        Find<Border>("GameBarFill").Width = 230 * percent / 100.0;
        Find<TextBlock>("GameProgress").Text = $"{percent}%   ·   {_text.Format("of", unlocked, total)}";
        var cover = game?.CoverUri ?? summary?.CoverUri;
        Find<Border>("GameCoverFrame").Visibility = cover is null ? Visibility.Collapsed : Visibility.Visible;
        Find<ImageBrush>("GameCover").ImageSource = Picture(cover, 460);
        ShowGrades(Find<StackPanel>("GameGrades"), game, 18);
        if (game is not null) ShowHero(game.HeroUri);
    }

    private void ShowGame()
    {
        if (_openGame is null || !_games.TryGetValue(_openGame, out var cached)) return;
        var list = Find<ListView>("Trophies");
        var selected = (_detail >= 0 ? _rows.ElementAtOrDefault(_detail) : _rows.ElementAtOrDefault(FocusedIndex(list)))?.Id;
        ShowSummary();

        IEnumerable<Trophy> rows = cached.Game.Achievements.Where(trophy => _filter == 0 || trophy.Unlocked == (_filter == 1));
        rows = SortKeys[_sort] switch
        {
            "sort-recent" => rows.OrderByDescending(trophy => trophy.EarnedTimeMs ?? 0),
            "sort-rarity" => rows.OrderBy(trophy => trophy.RarityPercent ?? 101),
            "sort-grade" => rows.OrderBy(trophy => Array.IndexOf(Grades, trophy.Grade)),
            "sort-progress" => rows.OrderBy(trophy => trophy.Unlocked).ThenByDescending(Ratio),
            _ => rows,
        };
        _rows = [.. rows];

        var filters = Find<StackPanel>("Filters");
        filters.Children.Clear();
        for (var index = 0; index < FilterKeys.Length; index++)
        {
            var value = index;
            var tab = new Button
            {
                Style = (Style)_root.Resources["Tab"], Content = _text[FilterKeys[index]],
                Background = new SolidColorBrush(index == _filter ? Colors.White : Color.FromArgb(38, 255, 255, 255)),
                Foreground = new SolidColorBrush(index == _filter ? Color.FromArgb(255, 10, 15, 34) : Colors.White),
            };
            tab.Click += (_, _) => SetFilter(value);
            filters.Children.Add(tab);
        }
        Find<TextBlock>("SortText").Text = _text.Format("sort", _text[SortKeys[_sort]]);
        Find<TextBlock>("EmptyFilter").Visibility = _rows.Count == 0 ? Visibility.Visible : Visibility.Collapsed;

        var position = Math.Max(0, _rows.FindIndex(trophy => trophy.Id == selected));
        Fill(list, _rows.Count, position, _detail < 0);
        if (_target is { } target && target.ConfigName == _openGame)
        {
            _target = null;
            var index = _rows.FindIndex(trophy => trophy.Id == target.TrophyId);
            if (index >= 0) { OpenDetail(index, silent: true); return; }
            _fromNotification = false;
            if (_detail >= 0) { HideDetail(); ShowHints(); FocusItem(list, position); }
        }
        if (_detail < 0) return;
        _detail = position;
        ShowDetail();
    }

    private void SetFilter(int value)
    {
        _filter = (value + FilterKeys.Length) % FilterKeys.Length;
        _entering = true;
        _sounds.Play(Sound.Change);
        ShowGame();
        if (_rows.Count == 0) Focus(FocusState.Programmatic);
    }

    private void OnTrophyRow(ListViewBase sender, ContainerContentChangingEventArgs args)
    {
        if (args.InRecycleQueue || args.ItemIndex >= _rows.Count) return;
        var trophy = _rows[args.ItemIndex];
        var row = (FrameworkElement)args.ItemContainer.ContentTemplateRoot;
        var concealed = IsConcealed(trophy);
        var title = concealed ? _text["hidden"] : trophy.Name;
        Get<TextBlock>(row, "Title").Text = title;
        Get<TextBlock>(row, "Text").Text = concealed ? _text["hidden-text"] : trophy.Description;
        var imageUri = concealed ? null : trophy.ImageUri;
        Get<FontIcon>(row, "Unknown").Visibility = imageUri is null ? Visibility.Visible : Visibility.Collapsed;
        row.Tag = trophy;
        ShowIcon(Get<ImageBrush>(row, "Icon"), Get<Border>(row, "IconHost"), imageUri, trophy.Unlocked, 112, () => ReferenceEquals(row.Tag, trophy));

        // Earned: full colour, grade-coloured edge and tick. Locked: grey, dark, outlined cup and padlock.
        var grade = GradeBrush(trophy.Grade);
        Get<Border>(row, "Edge").Background = trophy.Unlocked ? grade : null;
        Get<Border>(row, "IconFrame").BorderBrush = trophy.Unlocked ? grade : Brush(0x33FFFFFF);
        Get<Border>(row, "Mark").Background = trophy.Unlocked ? Brush(EarnedColor) : Brush(0xFF3A4563);
        var mark = Get<FontIcon>(row, "MarkIcon");
        mark.Glyph = trophy.Unlocked ? TickGlyph : LockGlyph;
        mark.Foreground = trophy.Unlocked ? Brush(0xFF06251A) : Brush(0xFFD5DCF0);
        var cup = Get<Windows.UI.Xaml.Shapes.Path>(row, "Cup");
        cup.Fill = trophy.Unlocked ? grade : null;
        cup.Stroke = trophy.Unlocked ? null : grade;
        cup.StrokeThickness = 1.5;
        cup.Opacity = trophy.Unlocked ? 1 : 0.55;
        var side = Get<TextBlock>(row, "Side");
        side.Text = trophy is { Unlocked: true, EarnedTimeMs: { } time } ? _text.Date(time, "d MMM yyyy")
            : _text[trophy.Unlocked ? "is-earned" : "not-earned"];
        side.Foreground = trophy.Unlocked ? Brush(EarnedColor) : Brush(0xFF8A95B3);
        var rarity = Get<TextBlock>(row, "Rarity");
        rarity.Text = trophy.RarityPercent is { } percent ? percent.ToString("0.#", _text.Culture) + "%" : "";
        rarity.Visibility = rarity.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        var progress = !trophy.Unlocked && !concealed && Ratio(trophy) > 0;
        Get<Grid>(row, "Progress").Visibility = progress ? Visibility.Visible : Visibility.Collapsed;
        Get<Border>(row, "ProgressBar").Width = 180 * Ratio(trophy);
        Get<TextBlock>(row, "ProgressText").Text = progress ? ProgressText(trophy) : "";
        Get<TextBlock>(row, "Title").Foreground = trophy.Unlocked ? Brush(0xFFFFFFFF) : Brush(0xFFA3ADC8);
        Get<TextBlock>(row, "Text").Foreground = trophy.Unlocked ? Brush(0xFFC6CEE4) : Brush(0xFF7C87A6);
        Windows.UI.Xaml.Automation.AutomationProperties.SetName(args.ItemContainer,
            $"{title}, {_text[trophy.Grade]}, {_text[trophy.Unlocked ? "is-earned" : "not-earned"]}");
        StyleRow(row, false);
        // The focused trophy stays in the middle while the list slides.
        Prepare(args.ItemContainer, new BringIntoViewOptions { VerticalAlignmentRatio = 0.5 });
        EnterItem(args.ItemContainer, args.ItemIndex, 0, 36);
        args.Handled = true;
    }

    private static void StyleRow(FrameworkElement row, bool focused)
    {
        var border = (Border)row;
        var earned = border.Tag is Trophy { Unlocked: true };
        border.Background = Brush(focused ? 0xF02C3A68 : earned ? 0xB31F2B52 : 0x59090D1C);
        border.BorderBrush = Brush(focused ? 0xFFFFFFFF : 0x00FFFFFF);
        if (Motion.Enabled) row.ScaleTransition ??= new Vector3Transition { Duration = TimeSpan.FromMilliseconds(200) };
        row.CenterPoint = new Vector3(row.ActualSize / 2, 0);
        row.Scale = focused ? new Vector3(1.012f, 1.03f, 1) : Vector3.One;
    }

    private void OnRowFocus(object source, bool focused)
    {
        if (source is not ListViewItem { ContentTemplateRoot: FrameworkElement row }) return;
        StyleRow(row, focused);
        if (focused) PlayMove();
    }

    // ---- Trophy details ------------------------------------------------------------------------

    private void OpenDetail(int index, bool silent = false)
    {
        if (index < 0 || index >= _rows.Count) return;
        if (!silent) _sounds.Play(Sound.Open);
        _detail = index;
        ShowDetail();
        var detail = Find<Grid>("Detail");
        detail.Visibility = Visibility.Visible;
        detail.Opacity = 1;
        detail.UpdateLayout();
        Motion.Enter(Find<Border>("DetailCard"), 0, 24, 360, scale: 0.94f);
        Find<ContentControl>("DetailFocus").Focus(FocusState.Programmatic);
    }

    private void CloseDetail()
    {
        if (_detail < 0) return;
        _sounds.Play(Sound.Back);
        var index = _detail;
        _detail = -1;
        HideDetail();
        ShowHints();
        // Rebuild the rows: a trophy may have been revealed.
        Fill(Find<ListView>("Trophies"), _rows.Count, index, true);
    }

    private void Reveal()
    {
        if (_detail < 0 || !IsConcealed(_rows[_detail])) return;
        _revealed.Add(_openGame + "\n" + _rows[_detail].Id);
        _sounds.Play(Sound.Open);
        ShowDetail();
    }

    private void ShowDetail()
    {
        if (_detail >= _rows.Count) { CloseDetail(); return; }
        var trophy = _rows[_detail];
        var concealed = IsConcealed(trophy);
        Find<TextBlock>("DetailPosition").Text = _text.Format("of", _detail + 1, _rows.Count);
        Find<TextBlock>("DetailTitle").Text = concealed ? _text["hidden"] : trophy.Name;
        Find<TextBlock>("DetailText").Text = concealed ? _text["hidden-text"] : trophy.Description;
        var imageUri = concealed ? null : trophy.ImageUri;
        Find<FontIcon>("DetailUnknown").Visibility = imageUri is null ? Visibility.Visible : Visibility.Collapsed;
        ShowIcon(Find<ImageBrush>("DetailIcon"), Find<Border>("DetailIconHost"), imageUri, trophy.Unlocked, 304,
            () => _rows.ElementAtOrDefault(_detail) == trophy);
        Find<Border>("DetailFrame").BorderBrush = trophy.Unlocked ? GradeBrush(trophy.Grade) : Brush(0x40FFFFFF);
        Find<Border>("DetailState").Background = trophy.Unlocked ? Brush(EarnedColor) : Brush(0xFF2A3350);
        Find<FontIcon>("DetailStateIcon").Glyph = trophy.Unlocked ? TickGlyph : LockGlyph;
        Find<TextBlock>("DetailStateText").Text = _text[trophy.Unlocked ? "is-earned" : "not-earned"];
        Find<FontIcon>("DetailStateIcon").Foreground = Find<TextBlock>("DetailStateText").Foreground =
            trophy.Unlocked ? Brush(0xFF06251A) : Brush(0xFFC6CEE4);

        var facts = Find<Grid>("DetailFacts");
        facts.Children.Clear();
        facts.ColumnDefinitions.Clear();
        AddFact(facts, _text[trophy.GradeSource switch { "rarity" => "grade-rarity", "fallback" => "grade-default", _ => "grade" }], _text[trophy.Grade], trophy.Grade);
        AddFact(facts, _text["rarity"], trophy.RarityPercent is { } rarity
            ? $"{rarity.ToString("0.#", _text.Culture)}% · {_text.Rarity(rarity)}" : _text["unknown"]);
        if (trophy is { Unlocked: true, EarnedTimeMs: { } time }) AddFact(facts, _text["date"], _text.Date(time, "d MMM yyyy, HH:mm"));

        var progress = !trophy.Unlocked && !concealed && trophy.MaxProgress > 1;
        Find<StackPanel>("DetailProgress").Visibility = progress ? Visibility.Visible : Visibility.Collapsed;
        Find<Border>("DetailBar").Width = Math.Max(0, Math.Min(612, _root.Width - 126)) * Ratio(trophy);
        Find<TextBlock>("DetailProgressText").Text = progress ? ProgressText(trophy) : "";
        ShowHints();
    }

    private static void AddFact(Grid grid, string label, string value, string? grade = null)
    {
        grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var line = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 7, HorizontalAlignment = HorizontalAlignment.Center };
        if (grade is not null) line.Children.Add(Cup(grade, 18));
        line.Children.Add(new TextBlock { Text = value, FontSize = 15, FontWeight = FontWeights.SemiBold });
        var cell = new StackPanel { Spacing = 4 };
        cell.Children.Add(new TextBlock
        {
            Text = label, FontSize = 12, HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = new SolidColorBrush(Color.FromArgb(255, 147, 160, 194)),
        });
        cell.Children.Add(line);
        var card = new Border
        {
            Child = cell, Padding = new Thickness(10), CornerRadius = new CornerRadius(12),
            Background = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
        };
        Grid.SetColumn(card, grid.ColumnDefinitions.Count - 1);
        grid.Children.Add(card);
    }

    // ---- Input ---------------------------------------------------------------------------------

    private readonly Dictionary<VirtualKey, long> _pressed = [];

    private bool OnKey(VirtualKey key, bool wasDown) => IsHeld(key, wasDown) || HandleKey(key);

    private bool HasFocus()
    {
        for (var item = FocusManager.GetFocusedElement() as DependencyObject; item is not null; item = VisualTreeHelper.GetParent(item))
            if (item == this) return true;
        return false;
    }

    private void RestoreFocus()
    {
        if (_detail >= 0 && Find<ContentControl>("DetailFocus").Focus(FocusState.Programmatic)) return;
        var list = Find<ListView>(_openGame is null ? "Games" : "Trophies");
        if (!list.Items.Any() || !list.Focus(FocusState.Keyboard)) Focus(FocusState.Programmatic);
    }

    private long _openedAt = Environment.TickCount64;
    private long _buttonsFrom = Environment.TickCount64;
    private bool _openerReleased;

    // Buttons act once per press. The one that opened this page is often still down when the page
    // appears, and the page receives it as new: without this, R3 would close what it just opened.
    private bool IsHeld(VirtualKey key, bool wasDown)
    {
        if (key is not (VirtualKey.GamepadRightThumbstickButton or VirtualKey.F11 or VirtualKey.GamepadB
            or VirtualKey.Escape or VirtualKey.Back or VirtualKey.GoBack)) return false;
        var now = Environment.TickCount64;
        var opener = !_openerReleased && key is (VirtualKey.GamepadRightThumbstickButton or VirtualKey.F11);
        var last = _pressed.TryGetValue(key, out var time) ? time : opener ? _buttonsFrom : long.MinValue / 2;
        _pressed[key] = now;
        // "wasDown" alone is not enough: the release may have gone to another window.
        return now - last < 700 && (wasDown || opener);
    }

    // Bumpers are left alone: Game Bar uses them to move between widgets.
    private bool HandleKey(VirtualKey key)
    {
        _moved = IsDirection(key) || key is VirtualKey.Left or VirtualKey.Right or VirtualKey.GamepadDPadLeft or VirtualKey.GamepadDPadRight
            or VirtualKey.GamepadLeftThumbstickLeft or VirtualKey.GamepadLeftThumbstickRight;
        if (key is VirtualKey.GamepadRightThumbstickButton or VirtualKey.F11) { _sounds.Play(_fullScreen ? Sound.Back : Sound.Open); FullScreenRequested?.Invoke(); return true; }
        if (_detail >= 0)
        {
            switch (key)
            {
                case VirtualKey.GamepadB or VirtualKey.Escape or VirtualKey.Back or VirtualKey.GoBack:
                    if (_fromNotification) CloseRequested?.Invoke();
                    else CloseDetail();
                    return true;
                case VirtualKey.GamepadA or VirtualKey.Enter or VirtualKey.Space: Reveal(); return true;
                case VirtualKey.GamepadDPadLeft or VirtualKey.GamepadLeftThumbstickLeft or VirtualKey.Left or VirtualKey.GamepadLeftTrigger: Step(-1); return true;
                case VirtualKey.GamepadDPadRight or VirtualKey.GamepadLeftThumbstickRight or VirtualKey.Right or VirtualKey.GamepadRightTrigger: Step(1); return true;
                default: return IsDirection(key);
            }
        }
        if (_openGame is null)
        {
            if (_fullScreen && key is (VirtualKey.GamepadB or VirtualKey.GoBack or VirtualKey.Escape)) { CloseRequested?.Invoke(); return true; }
            if (key is not (VirtualKey.GamepadY or VirtualKey.M)) return false;
            _sounds.Toggle();
            _sounds.Play(Sound.Change);
            ShowHints();
            return true;
        }
        switch (key)
        {
            case VirtualKey.GamepadB or VirtualKey.Escape or VirtualKey.Back or VirtualKey.GoBack: CloseGame(); return true;
            case VirtualKey.GamepadX or VirtualKey.F or VirtualKey.GamepadRightTrigger: SetFilter(_filter + 1); return true;
            case VirtualKey.GamepadLeftTrigger: SetFilter(_filter - 1); return true;
            case VirtualKey.GamepadY or VirtualKey.O:
                _sort = (_sort + 1) % SortKeys.Length;
                _entering = true;
                _sounds.Play(Sound.Change);
                ShowGame();
                return true;
            default: return false;
        }
    }

    private static bool IsDirection(VirtualKey key) => key is VirtualKey.Up or VirtualKey.Down or VirtualKey.Tab
        or VirtualKey.GamepadDPadUp or VirtualKey.GamepadDPadDown or VirtualKey.GamepadLeftThumbstickUp or VirtualKey.GamepadLeftThumbstickDown;

    private void Step(int offset)
    {
        var next = _detail + offset;
        if (next < 0 || next >= _rows.Count) return;
        _detail = next;
        _sounds.Play(Sound.Move);
        ShowDetail();
        Motion.Enter(Find<Border>("DetailCard"), offset * 70, 0, 300);
    }

    // ---- Shared pieces -------------------------------------------------------------------------

    private void Localize()
    {
        Find<TextBlock>("HomeTitle").Text = _text["title"];
        Find<TextBlock>("EmptyFilter").Text = _text["empty"];
        ShowHints();
    }

    private void ShowHints()
    {
        (string, string, VirtualKey?) back = ("B", "back", VirtualKey.GamepadB), browse = ("◄ ►", "browse", null);
        (string, string, VirtualKey?) screen = ("R3", _fullScreen ? "game-bar" : "full-screen", VirtualKey.GamepadRightThumbstickButton);
        Hints(Find<StackPanel>("Hints"), _openGame is null
            ? [("A", "open", null), ("Y", _sounds.Mode switch { SoundMode.Off => "sound-off", SoundMode.All when _fullScreen => "sound-music", _ => "sound-on" }, VirtualKey.GamepadY), screen, .. _fullScreen ? [back] : Array.Empty<(string, string, VirtualKey?)>()]
            : [("A", "open", null), ("X", "filter", VirtualKey.GamepadX), ("Y", "order", VirtualKey.GamepadY), screen, back]);
        Find<StackPanel>("Hints").Visibility = _detail >= 0 ? Visibility.Collapsed : Visibility.Visible;
        var reveal = _detail >= 0 && _detail < _rows.Count && IsConcealed(_rows[_detail]);
        Hints(Find<StackPanel>("DetailHints"), reveal ? [("A", "reveal", VirtualKey.GamepadA), browse, screen, back] : [browse, screen, back]);
    }

    private void Hints(StackPanel panel, (string Button, string Text, VirtualKey? Key)[] hints)
    {
        panel.Children.Clear();
        foreach (var (button, text, key) in hints)
        {
            var hint = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Background = Brush(0x00FFFFFF) };
            // With a mouse the hints are the buttons.
            if (key is { } value) hint.Tapped += (_, _) => HandleKey(value);
            hint.Children.Add(new Border
            {
                MinWidth = 24, Height = 24, CornerRadius = new CornerRadius(12), Padding = new Thickness(7, 0, 7, 0),
                Background = new SolidColorBrush(Color.FromArgb(48, 255, 255, 255)),
                Child = new TextBlock
                {
                    Text = button, FontSize = 12, FontWeight = FontWeights.Bold,
                    HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
                },
            });
            hint.Children.Add(new TextBlock { Text = _text[text], FontSize = 13, VerticalAlignment = VerticalAlignment.Center });
            panel.Children.Add(hint);
        }
    }

    private void Arrange(Size size)
    {
        var scale = Math.Max(1, Math.Min(size.Width / 1280, size.Height / 720));
        var width = _root.Width = size.Width / scale;
        var height = _root.Height = size.Height / scale;
        if (Math.Abs(scale - _scale) > 0.05) { _scale = scale; _rescale.Stop(); _rescale.Start(); } // Sharper images.
        var narrow = width < 780;
        Find<ScrollViewer>("SidePanel").Visibility = narrow ? Visibility.Collapsed : Visibility.Visible;
        Find<ColumnDefinition>("SideColumn").Width = new GridLength(narrow ? 0 : 230);
        Find<Grid>("GamePage").ColumnSpacing = narrow ? 0 : 28;
        Find<TextBlock>("NarrowTitle").Visibility = narrow ? Visibility.Visible : Visibility.Collapsed;
        Find<TextBlock>("SortText").Visibility = width < 560 ? Visibility.Collapsed : Visibility.Visible;
        Find<TextBlock>("HomeTotals").Visibility = narrow ? Visibility.Collapsed : Visibility.Visible;
        var hero = Find<Image>("Hero");
        hero.Width = width;
        hero.Height = Math.Max(height, width * 9 / 16);
    }

    private void ShowHero(string? uri)
    {
        if (uri == _heroUri) return;
        _heroUri = uri;
        var hero = Find<Image>("Hero");
        hero.Opacity = 0;
        if (uri is null) return;
        var picture = Picture(uri, 1600)!;
        picture.ImageOpened += (_, _) => { if (_heroUri != uri) return; hero.Opacity = 0.75; Motion.Enter(Find<Grid>("HeroHost"), 0, 0, 1400, scale: 1.06f); };
        hero.Source = picture;
    }

    // Items are plain indexes: the rows are filled in ContainerContentChanging, which keeps lists virtualized.
    private void Fill(ListView list, int count, int index, bool focus)
    {
        if (count > 0 && _entering) { _entering = false; _enterUntil = DateTime.UtcNow.AddMilliseconds(250); }
        list.ItemsSource = Enumerable.Range(0, count).Select(value => value.ToString()).ToList();
        if (count > 0 && focus) FocusItem(list, index);
        else if (count > 0) list.ScrollIntoView(list.Items[index]);
    }

    private static void FocusItem(ListView list, int index)
    {
        if (index < 0 || index >= list.Items.Count) return;
        list.UpdateLayout();
        list.ScrollIntoView(list.Items[index]);
        list.UpdateLayout();
        (list.ContainerFromIndex(index) as Control)?.Focus(FocusState.Keyboard);
    }

    private static int FocusedIndex(ListView list) =>
        FocusManager.GetFocusedElement() is ListViewItem item ? list.IndexFromContainer(item) : -1;

    private bool IsConcealed(Trophy trophy) => trophy.Concealed && !_revealed.Contains(_openGame + "\n" + trophy.Id);

    private static double Ratio(Trophy trophy) =>
        trophy is { Progress: { } value, MaxProgress: > 0 and { } maximum } ? Math.Clamp(value / maximum, 0, 1) : 0;

    private string ProgressText(Trophy trophy) =>
        $"{(trophy.Progress ?? 0).ToString("0.##", _text.Culture)} / {trophy.MaxProgress!.Value.ToString("0.##", _text.Culture)}  ·  {Ratio(trophy):P0}";

    // Every container asks its list to bring it into view: choose where it stops, and slide there.
    private static void Prepare(Control container, BringIntoViewOptions options)
    {
        if (container.Tag is not null) return;
        container.Tag = true;
        options.AnimationDesired = Motion.Enabled;
        container.BringIntoViewRequested += (_, request) =>
        {
            // Our own request has an alignment; the one made by the focus change does not.
            if (!double.IsNaN(request.VerticalAlignmentRatio) || !double.IsNaN(request.HorizontalAlignmentRatio)) return;
            request.Handled = true;
            container.StartBringIntoView(options);
        };
    }

    // Items of a page that was just opened come in one after the other.
    private void EnterItem(UIElement container, int index, float x, float y)
    {
        if (DateTime.UtcNow < _enterUntil) Motion.Enter(container, x, y, 380, Math.Min(index, 12) * 28);
    }

    // Only moves made by the user are heard, not the focus restored after a refresh.
    private void PlayMove()
    {
        if (_moved) _sounds.Play(Sound.Move);
        _moved = false;
    }

    private async void ShowIcon(ImageBrush brush, UIElement host, string? uri, bool earned, int width, Func<bool> current)
    {
        brush.ImageSource = earned ? Picture(uri, width) : null;
        host.Opacity = earned ? 1 : 0.5;
        if (earned || uri is null) return;
        ImageSource? grey = await GreyImages.GetAsync(uri, (int)(width * _scale));
        if (current()) brush.ImageSource = grey ?? Picture(uri, width);
    }

    private BitmapImage? Picture(string? uri, int width) => uri is null ? null
        : new BitmapImage { DecodePixelType = DecodePixelType.Logical, DecodePixelWidth = (int)(width * _scale), UriSource = new Uri(uri) };

    private static SolidColorBrush Brush(uint argb) =>
        new(Color.FromArgb((byte)(argb >> 24), (byte)(argb >> 16), (byte)(argb >> 8), (byte)argb));

    private static SolidColorBrush GradeBrush(string grade) => new(GradeColors.GetValueOrDefault(grade, GradeColors["bronze"]));

    private static Windows.UI.Xaml.Shapes.Path Cup(string grade, double size) => new()
    {
        Data = (Geometry)XamlBindingHelper.ConvertValue(typeof(Geometry), CupPath), Width = size, Height = size,
        Stretch = Stretch.Uniform, Fill = GradeBrush(grade), VerticalAlignment = VerticalAlignment.Center,
    };

    private T Find<T>(string name) where T : class => (T)_root.FindName(name);
    private static T Get<T>(FrameworkElement template, string name) where T : class => (T)template.FindName(name);
}
