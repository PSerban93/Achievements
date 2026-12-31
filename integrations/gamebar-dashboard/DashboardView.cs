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

    public DashboardView()
    {
        using var stream = typeof(DashboardView).Assembly.GetManifestResourceStream("Dashboard.xaml.xml")!;
        using var reader = new StreamReader(stream);
        _root = (Grid)XamlReader.Load(reader.ReadToEnd());
        Content = _root;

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
        PreviewKeyDown += (_, e) => e.Handled = HandleKey(e.OriginalKey);
        SizeChanged += (_, e) => Arrange(e.NewSize.Width);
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
            _session!.Cancel();
            _session = null;
            return;
        }
        _session = new CancellationTokenSource();
        _poll.Start();
        await RefreshAsync();
    }

    public void SetBackdropOpacity(double opacity) => Find<Grid>("Backdrop").Opacity = opacity;

    private async Task RefreshAsync()
    {
        if (_refreshing || _session is not { } session) return;
        _refreshing = true;
        try
        {
            var response = await _client.GetLibraryAsync(_libraryRevision, session.Token);
            if (response?.Library is { } library)
            {
                _libraryRevision = response.Revision ?? "";
                if (library.Language != _library?.Language) { _text = new Strings(library.Language); Localize(); }
                _library = library;
                ShowLibrary();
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
        args.Handled = true;
    }

    private static void StyleTile(FrameworkElement tile, bool focused)
    {
        Get<Border>(tile, "Ring").Opacity = focused ? 1 : 0;
        tile.ScaleTransition ??= new Vector3Transition { Duration = TimeSpan.FromMilliseconds(160) };
        tile.CenterPoint = new Vector3(75, 102, 0);
        tile.Scale = focused ? new Vector3(1.07f, 1.07f, 1) : Vector3.One;
    }

    private void OnTileFocus(object source, bool focused)
    {
        if (source is not ListViewItem { ContentTemplateRoot: FrameworkElement tile } item) return;
        StyleTile(tile, focused);
        var index = Find<ListView>("Games").IndexFromContainer(item);
        if (!focused || index < 0 || index >= _tiles.Count) return;
        _focusedGame = _tiles[index];
        ShowFocusedGame();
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

    private async void OpenGame(string configName)
    {
        _openGame = configName;
        _filter = _sort = 0;
        _rows = [];
        Find<ListView>("Trophies").ItemsSource = null;
        Find<Grid>("Home").Visibility = Visibility.Collapsed;
        Find<Grid>("GamePage").Visibility = Visibility.Visible;
        ShowSummary();
        ShowHints();
        if (_games.ContainsKey(configName)) ShowGame();
        if (_session is not { } session) return;
        try { await LoadGameAsync(configName, session.Token); UpdateConnection(); }
        catch (OperationCanceledException) { /* Hidden while waiting. */ }
    }

    private void CloseGame()
    {
        var configName = _openGame;
        _openGame = null;
        Find<Grid>("GamePage").Visibility = Visibility.Collapsed;
        Find<Grid>("Home").Visibility = Visibility.Visible;
        ShowHints();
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
        if (_detail < 0) return;
        _detail = position;
        ShowDetail();
    }

    private void SetFilter(int value)
    {
        _filter = (value + FilterKeys.Length) % FilterKeys.Length;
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
        Get<ImageBrush>(row, "Icon").ImageSource = concealed ? null : Picture(trophy.ImageUri, 112);
        Get<FontIcon>(row, "Lock").Visibility = concealed || trophy.ImageUri is null ? Visibility.Visible : Visibility.Collapsed;
        var cup = Get<Windows.UI.Xaml.Shapes.Path>(row, "Cup");
        cup.Fill = GradeBrush(trophy.Grade);
        cup.Opacity = trophy.Unlocked ? 1 : 0.45;
        var side = Get<TextBlock>(row, "Side");
        side.Text = trophy switch
        {
            { Unlocked: true, EarnedTimeMs: { } time } => _text.Date(time, "d MMM yyyy"),
            { Unlocked: true } => _text["is-earned"],
            { RarityPercent: { } rarity } => rarity.ToString("0.#", _text.Culture) + "%",
            _ => "",
        };
        side.Visibility = side.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        var progress = !trophy.Unlocked && !concealed && Ratio(trophy) > 0;
        Get<Grid>(row, "Progress").Visibility = progress ? Visibility.Visible : Visibility.Collapsed;
        Get<Border>(row, "ProgressBar").Width = 180 * Ratio(trophy);
        Get<TextBlock>(row, "ProgressText").Text = progress ? ProgressText(trophy) : "";
        Get<TextBlock>(row, "Title").Opacity = Get<TextBlock>(row, "Text").Opacity = trophy.Unlocked ? 1 : 0.72;
        Windows.UI.Xaml.Automation.AutomationProperties.SetName(args.ItemContainer,
            $"{title}, {_text[trophy.Grade]}, {_text[trophy.Unlocked ? "is-earned" : "not-earned"]}");
        StyleRow(row, false);
        args.Handled = true;
    }

    private static void StyleRow(FrameworkElement row, bool focused)
    {
        var border = (Border)row;
        border.Background = new SolidColorBrush(focused ? Color.FromArgb(235, 44, 58, 104) : Color.FromArgb(120, 20, 27, 51));
        border.BorderBrush = new SolidColorBrush(focused ? Colors.White : Colors.Transparent);
    }

    private static void OnRowFocus(object source, bool focused)
    {
        if (source is ListViewItem { ContentTemplateRoot: FrameworkElement row }) StyleRow(row, focused);
    }

    // ---- Trophy details ------------------------------------------------------------------------

    private void OpenDetail(int index)
    {
        if (index < 0 || index >= _rows.Count) return;
        _detail = index;
        ShowDetail();
        var detail = Find<Grid>("Detail");
        detail.Visibility = Visibility.Visible;
        detail.Opacity = 1;
        detail.UpdateLayout();
        Find<ContentControl>("DetailFocus").Focus(FocusState.Programmatic);
    }

    private void CloseDetail()
    {
        if (_detail < 0) return;
        var index = _detail;
        _detail = -1;
        var detail = Find<Grid>("Detail");
        detail.Opacity = 0;
        detail.Visibility = Visibility.Collapsed;
        ShowHints();
        // Rebuild the rows: a trophy may have been revealed.
        Fill(Find<ListView>("Trophies"), _rows.Count, index, true);
    }

    private void Reveal()
    {
        if (_detail < 0 || !IsConcealed(_rows[_detail])) return;
        _revealed.Add(_openGame + "\n" + _rows[_detail].Id);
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
        Find<ImageBrush>("DetailIcon").ImageSource = concealed ? null : Picture(trophy.ImageUri, 304);
        Find<FontIcon>("DetailLock").Visibility = concealed || trophy.ImageUri is null ? Visibility.Visible : Visibility.Collapsed;

        var facts = Find<Grid>("DetailFacts");
        facts.Children.Clear();
        facts.ColumnDefinitions.Clear();
        AddFact(facts, _text[trophy.GradeSource switch { "rarity" => "grade-rarity", "fallback" => "grade-default", _ => "grade" }], _text[trophy.Grade], trophy.Grade);
        AddFact(facts, _text["rarity"], trophy.RarityPercent is { } rarity
            ? $"{rarity.ToString("0.#", _text.Culture)}% · {_text.Rarity(rarity)}" : _text["unknown"]);
        if (trophy is { Unlocked: true, EarnedTimeMs: { } time }) AddFact(facts, _text["date"], _text.Date(time, "d MMM yyyy, HH:mm"));
        else AddFact(facts, _text["state"], _text[trophy.Unlocked ? "is-earned" : "not-earned"]);

        var progress = !trophy.Unlocked && !concealed && trophy.MaxProgress > 1;
        Find<StackPanel>("DetailProgress").Visibility = progress ? Visibility.Visible : Visibility.Collapsed;
        Find<Border>("DetailBar").Width = Math.Max(0, Math.Min(612, ActualWidth - 126)) * Ratio(trophy);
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

    // Bumpers are left alone: Game Bar uses them to move between widgets.
    private bool HandleKey(VirtualKey key)
    {
        if (_detail >= 0)
        {
            switch (key)
            {
                case VirtualKey.GamepadB or VirtualKey.Escape or VirtualKey.Back or VirtualKey.GoBack: CloseDetail(); return true;
                case VirtualKey.GamepadA or VirtualKey.Enter or VirtualKey.Space: Reveal(); return true;
                case VirtualKey.GamepadDPadLeft or VirtualKey.GamepadLeftThumbstickLeft or VirtualKey.Left or VirtualKey.GamepadLeftTrigger: Step(-1); return true;
                case VirtualKey.GamepadDPadRight or VirtualKey.GamepadLeftThumbstickRight or VirtualKey.Right or VirtualKey.GamepadRightTrigger: Step(1); return true;
                default: return IsDirection(key);
            }
        }
        if (_openGame is null) return false;
        switch (key)
        {
            case VirtualKey.GamepadB or VirtualKey.Escape or VirtualKey.Back or VirtualKey.GoBack: CloseGame(); return true;
            case VirtualKey.GamepadX or VirtualKey.F or VirtualKey.GamepadRightTrigger: SetFilter(_filter + 1); return true;
            case VirtualKey.GamepadLeftTrigger: SetFilter(_filter - 1); return true;
            case VirtualKey.GamepadY or VirtualKey.O: _sort = (_sort + 1) % SortKeys.Length; ShowGame(); return true;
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
        ShowDetail();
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
        Hints(Find<StackPanel>("Hints"), _openGame is null ? [("A", "open")] : [("A", "open"), ("X", "filter"), ("Y", "order"), ("B", "back")]);
        Find<StackPanel>("Hints").Visibility = _detail >= 0 ? Visibility.Collapsed : Visibility.Visible;
        var reveal = _detail >= 0 && _detail < _rows.Count && IsConcealed(_rows[_detail]);
        Hints(Find<StackPanel>("DetailHints"), reveal ? [("A", "reveal"), ("◄ ►", "browse"), ("B", "back")] : [("◄ ►", "browse"), ("B", "back")]);
    }

    private void Hints(StackPanel panel, (string Button, string Text)[] hints)
    {
        panel.Children.Clear();
        foreach (var (button, text) in hints)
        {
            var hint = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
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

    private void Arrange(double width)
    {
        var narrow = width < 780;
        Find<ScrollViewer>("SidePanel").Visibility = narrow ? Visibility.Collapsed : Visibility.Visible;
        Find<ColumnDefinition>("SideColumn").Width = new GridLength(narrow ? 0 : 230);
        Find<Grid>("GamePage").ColumnSpacing = narrow ? 0 : 28;
        Find<TextBlock>("NarrowTitle").Visibility = narrow ? Visibility.Visible : Visibility.Collapsed;
        Find<TextBlock>("SortText").Visibility = width < 560 ? Visibility.Collapsed : Visibility.Visible;
        Find<TextBlock>("HomeTotals").Visibility = narrow ? Visibility.Collapsed : Visibility.Visible;
        var hero = Find<Image>("Hero");
        hero.Width = width;
        hero.Height = Math.Max(ActualHeight, width * 9 / 16);
    }

    private void ShowHero(string? uri)
    {
        if (uri == _heroUri) return;
        _heroUri = uri;
        var hero = Find<Image>("Hero");
        hero.Opacity = 0;
        if (uri is null) return;
        var picture = Picture(uri, 1600)!;
        picture.ImageOpened += (_, _) => { if (_heroUri == uri) hero.Opacity = 0.75; };
        hero.Source = picture;
    }

    // Items are plain indexes: the rows are filled in ContainerContentChanging, which keeps lists virtualized.
    private void Fill(ListView list, int count, int index, bool focus)
    {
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

    private static BitmapImage? Picture(string? uri, int width) =>
        uri is null ? null : new BitmapImage { DecodePixelType = DecodePixelType.Logical, DecodePixelWidth = width, UriSource = new Uri(uri) };

    private static SolidColorBrush GradeBrush(string grade) => new(GradeColors.GetValueOrDefault(grade, GradeColors["bronze"]));

    private static Windows.UI.Xaml.Shapes.Path Cup(string grade, double size) => new()
    {
        Data = (Geometry)XamlBindingHelper.ConvertValue(typeof(Geometry), CupPath), Width = size, Height = size,
        Stretch = Stretch.Uniform, Fill = GradeBrush(grade), VerticalAlignment = VerticalAlignment.Center,
    };

    private T Find<T>(string name) where T : class => (T)_root.FindName(name);
    private static T Get<T>(FrameworkElement template, string name) where T : class => (T)template.FindName(name);
}
