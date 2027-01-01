using System.Globalization;

namespace AchievementsDashboard;

/// <summary>Interface text in the language selected in Achievements (English when not translated).</summary>
public sealed class Strings
{
    private static readonly Dictionary<string, (string English, string Italian)> Table = new()
    {
        ["title"] = ("Trophies", "Trofei"),
        ["totals"] = ("{0} trophies earned   ·   {1} games   ·   {2} completed", "{0} trofei ottenuti   ·   {1} giochi   ·   {2} completati"),
        ["current"] = ("Current", "In corso"),
        ["of"] = ("{0} of {1}", "{0} di {1}"),
        ["played"] = ("{0} h {1:00} min played", "{0} h {1:00} min di gioco"),
        ["last"] = ("Last activity {0}", "Ultima attività {0}"),
        ["all"] = ("All", "Tutti"), ["earned"] = ("Earned", "Ottenuti"), ["locked"] = ("To earn", "Da ottenere"),
        ["sort"] = ("Sort: {0}", "Ordine: {0}"),
        ["sort-default"] = ("game order", "del gioco"), ["sort-recent"] = ("most recent", "più recenti"),
        ["sort-rarity"] = ("rarest", "più rari"), ["sort-grade"] = ("grade", "grado"), ["sort-progress"] = ("closest to done", "più vicini"),
        ["empty"] = ("No trophies here", "Nessun trofeo qui"),
        ["hidden"] = ("Hidden trophy", "Trofeo nascosto"),
        ["hidden-text"] = ("Reveal it to read what it asks for.", "Rivelalo per leggere cosa richiede."),
        ["platinum"] = ("Platinum", "Platino"), ["gold"] = ("Gold", "Oro"), ["silver"] = ("Silver", "Argento"), ["bronze"] = ("Bronze", "Bronzo"),
        ["grade"] = ("Grade", "Grado"), ["grade-rarity"] = ("Grade (by rarity)", "Grado (da rarità)"), ["grade-default"] = ("Grade (default)", "Grado (predefinito)"),
        ["rarity"] = ("Rarity", "Rarità"), ["date"] = ("Earned on", "Ottenuto il"), ["state"] = ("Status", "Stato"),
        ["unknown"] = ("Unknown", "Non nota"), ["not-earned"] = ("Not earned", "Non ottenuto"), ["is-earned"] = ("Earned", "Ottenuto"),
        ["ultra-rare"] = ("Ultra rare", "Ultra raro"), ["very-rare"] = ("Very rare", "Molto raro"), ["rare"] = ("Rare", "Raro"), ["common"] = ("Common", "Comune"),
        ["open"] = ("Open", "Apri"), ["back"] = ("Back", "Indietro"), ["filter"] = ("Filter", "Filtro"), ["order"] = ("Sort", "Ordina"),
        ["browse"] = ("Previous / next", "Precedente / successivo"), ["reveal"] = ("Reveal", "Rivela"),
        ["full-screen"] = ("Full screen", "Schermo intero"), ["game-bar"] = ("Game Bar", "Game Bar"),
        ["sound-music"] = ("Music and sounds", "Musica e suoni"), ["sound-on"] = ("Sounds only", "Solo suoni"), ["sound-off"] = ("Sound off", "Suoni spenti"),
        ["loading"] = ("Loading your trophies…", "Carico i tuoi trofei…"),
        ["closed"] = ("Achievements is not running", "Achievements non è aperto"),
        ["closed-text"] = ("Start the app: this page connects by itself.", "Avvia l'app: questa pagina si collega da sola."),
        ["outdated"] = ("Achievements needs an update", "Achievements va aggiornato"),
        ["outdated-text"] = ("This version does not support the dashboard yet.", "Questa versione non supporta ancora la dashboard."),
        ["no-games"] = ("No games yet", "Ancora nessun gioco"),
        ["no-games-text"] = ("Games appear here when Achievements finds their trophies.", "I giochi compaiono qui quando Achievements trova i loro trofei."),
        ["offline"] = ("Achievements was closed: showing the last data.", "Achievements è stato chiuso: vedi gli ultimi dati."),
    };

    private readonly bool _italian;

    public Strings(string? language)
    {
        _italian = string.IsNullOrEmpty(language)
            ? CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "it"
            : language.StartsWith("it", StringComparison.OrdinalIgnoreCase);
        Culture = CultureInfo.GetCultureInfo(_italian ? "it-IT" : "en-US");
    }

    public CultureInfo Culture { get; }
    public string this[string key] => _italian ? Table[key].Italian : Table[key].English;
    public string Format(string key, params object[] values) => string.Format(Culture, this[key], values);

    public string Rarity(double percent) => this[percent switch { < 5 => "ultra-rare", < 15 => "very-rare", < 50 => "rare", _ => "common" }];
    public string Date(double milliseconds, string format) =>
        DateTimeOffset.FromUnixTimeMilliseconds((long)milliseconds).ToLocalTime().ToString(format, Culture);
}
