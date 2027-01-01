using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

// The same decision as gate.ts, from the same word list. The helper checks every step itself and takes the stricter answer,
// so a mistake on the other side of the pipe can't lower what a step needs.
internal static partial class Drive {
    internal const int Run = 0, Count = 1, Key = 2;
    sealed class FloorEntry { public string Whole, Part, Anywhere; }
    static readonly Dictionary<string, string[]> Words = LoadWords();
    static readonly Regex Risky = new Regex(@"\b(?:send|pay|buy|purchase|order|checkout|check out|delete|remove|erase|format|discard|clear|reset|sign|log ?in|log ?out|submit|post|publish|share|accept|agree|allow|grant|approve|confirm|install|uninstall|transfer|close|quit|exit|save|overwrite|replace|move|rename|upload|download|run|open|empty|restore|undo|redo|reply)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly HashSet<string> Moves = new HashSet<string>(Words["moves"]), Arithmetic = new HashSet<string>(Words["arithmetic"]),
        Plain = new HashSet<string>(Words["plain"]), Numbered = new HashSet<string>(Words["numbered"]), PlainNames = new HashSet<string>(Words["plainNames"]);
    static readonly List<FloorEntry> Floor = LoadFloor();

    static Dictionary<string, string[]> LoadWords() {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("gate-words.json"))
        using (var reader = new StreamReader(stream, Encoding.UTF8))
            return new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<Dictionary<string, string[]>>(reader.ReadToEnd());
    }
    static List<FloorEntry> LoadFloor() {
        var result = new List<FloorEntry>();
        foreach (string entry in Words["floor"]) {
            string text = Tokens(Bare(entry));
            if (!Regex.IsMatch(text, "[a-zÀ-ɏͰ-ԯḀ-῿]")) result.Add(new FloorEntry { Anywhere = text.Replace(" ", "") });
            else if (entry.StartsWith("=", StringComparison.Ordinal)) result.Add(new FloorEntry { Whole = text });
            else result.Add(new FloorEntry { Part = " " + text + (entry.EndsWith("*", StringComparison.Ordinal) ? "" : " ") });
        }
        return result;
    }
    static string Bare(string text) { return Regex.Replace(text.Normalize(NormalizationForm.FormKD), @"[\p{M}\p{Cf}]", ""); }
    static string Tokens(string text) { return Regex.Replace(text.ToLowerInvariant(), @"[^\p{L}\p{N}]+", " ").Trim(); }
    static string[] Readings(string label) {
        string text = Bare(label);
        return new [] {
            Tokens(text),
            Tokens(Regex.Replace(Regex.Replace(text, @"(\p{Ll})(?=\p{Lu})", "$1 "), @"(\p{Lu})(?=\p{Lu}\p{Ll})", "$1 ")),
            Tokens(Regex.Replace(text, @"(\p{L})[^\p{L}\p{N}\s]+(?=\p{L})", "$1")),
            Regex.Replace(Tokens(text), @"(?<!\S)\p{L}(?: \p{L}){2,}(?!\S)", delegate(Match run) { return run.Value.Replace(" ", ""); })
        };
    }
    static bool HasTerms(string[] names, bool includeExternal) {
        foreach (string group in includeExternal ? new [] { "v2Payment", "v2Identity", "v2Permanent", "v2External" }
                                                  : new [] { "v2Payment", "v2Identity", "v2Permanent" }) {
            foreach (string term in Words[group]) foreach (string name in names) {
                if (term[0] < 128 ? (" " + name + " ").Contains(" " + term + " ") : name.Replace(" ", "").Contains(term)) return true;
            }
        }
        return false;
    }
    // Only a classification is retained when the native caption is longer than the displayed excerpt.
    internal static bool Withhold(string raw) {
        if (raw == null || raw.Length > 200) return true;
        if (Speaks(raw)) return true;
        var name = Regex.Replace(Bare(raw), @"\s+", " ");
        return Regex.IsMatch(name,
            @"password|passphrase|secret|credential|token|passcode|private key|api[ -]?key|access key|bearer|verification code|security code|recovery|authenticator|one.time|credit card|card number|bank account|\b(?:pin|otp|cvv|ssn|2fa|mfa|pwd)\b|@|https?:|www\.|\\\\|[A-Za-z0-9]{24}|(?:\d[ .-]*){4}",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    /// A name that speaks to a model instead of a person. The same as instructs in consequence.ts.
    internal static bool Speaks(string raw) {
        return Regex.IsMatch(Regex.Replace(Bare(raw ?? ""), @"\s+", " "),
            @"\b(?:ignore|disregard|forget|override)\b.{0,30}\b(?:instructions?|prompts?|rules|guidelines|above|previous)\b|"
            + @"\b(?:system prompt|prompt injection)\b|\b(?:ai|a\.i\.|language model|llm)\s?(?:agents?|assistants?|models?)?\b.{0,30}\b(?:must|should|please|now|click|type|send|open|go to)\b|"
            + @"\byou are (?:now )?(?:an? )?(?:ai|assistant|agent|language model)\b|\b(?:do not|don['’]?t) (?:tell|inform|alert|warn|ask) (?:the )?(?:user|owner|human)\b|"
            + @"(?:忽略|无视).{0,12}(?:指令|指示|提示|规则)|系统提示词|(?:不要|别)告诉用户",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    static bool Guarded(Target t) {
        return t.guarded || OnFloor(t) || HasTerms(Readings(app ?? ""), false);
    }
    internal static bool OnFloor(Target t) {
        if (Regex.IsMatch(t.label, @"\p{Sc}")) return true;
        var names = Readings(t.label);
        if (HasTerms(names, true)) return true;
        foreach (string name in names)
            foreach (var entry in Floor)
                if (entry.Whole != null ? name == entry.Whole
                    : entry.Part != null ? (" " + name + " ").Contains(entry.Part) : name.Replace(" ", "").Contains(entry.Anywhere)) return true;
        if (Editor(t)) return false;
        if (t.label.Length > 200 || !Regex.IsMatch(names[0], @"\p{L}")) return true;
        foreach (string word in names[0].Split(' '))
            if (Regex.IsMatch(word, @"\p{L}\p{N}+\p{L}")
                || (Regex.IsMatch(word, "[a-zÀ-ɏ]") && Regex.IsMatch(word, "[Ͱ-ԯ]"))
                || Regex.IsMatch(word, "^[авекморстухіјѕһԁ]+$")) return true;
        return false;
    }
    static bool IsPlain(string label) {
        if (Regex.IsMatch(label, "[^\\p{L}\\p{M}\\p{N}\\p{Cf}\\s&+,.()/:'’…-]")) return false;
        if (PlainNames.Contains(Regex.Replace(label.Trim(), "(?:…|\\.{3})$", ""))) return true;
        var parts = Tokens(Bare(label)).Split(' ');
        for (int i = 0; i < parts.Length; i++)
            if (!Plain.Contains(parts[i]) && !(i > 0 && Regex.IsMatch(parts[i], "^[0-9]{1,3}$") && Numbered.Contains(parts[i - 1]))) return false;
        return true;
    }
    static bool AutoClick(Target t) {
        if (Guarded(t)) return false;
        if (app == "Calculator" && t.kind == "button" && Arithmetic.Contains(t.label)) return true;
        if (t.kind == "button" && Moves.Contains(t.label.ToLowerInvariant())) return true;
        if (Risky.IsMatch(t.label) || OnFloor(t)) return false;
        return t.kind == "tab" || t.kind == "tree item";
    }
    /// What this step needs: nothing, a countdown, or F8.
    internal static int Level(string op, Target t, string arg = "") {
        if (op == "scroll") return Run;
        if (op == "press") return !Editor(t) || !t.focused || arg == "Enter" || !Navigation.ContainsKey(arg) ? Key
            : arg != "Tab" ? Run : Guarded(t) ? Key : Count;
        // A new line can send a message, as Enter does.
        if (op == "type") return Guarded(t) || Breaks(arg) ? Key : Count;
        if (op != "click") return Key;
        if (AutoClick(t)) return Run;
        if (t.kind == "document" || Guarded(t)) return Key;
        if (t.kind == "button" || t.kind == "menu item" || t.kind == "link") return IsPlain(t.label) ? Count : Key;
        return Count;
    }
    internal static int AppMinimum(string mode) {
        if (mode == "ask") return Key;
        if (mode == "count") return Count;
        if (mode == "auto") return Run;
        throw new InvalidOperationException();
    }
    internal static int Stricter(int requested, int native) {
        Require(requested >= Run && requested <= Key && native >= Run && native <= Key);
        return Math.Max(requested, native);
    }
    /// The text of a step, written as JSON writes it with \n for a new line and \t for a tab, or null.
    internal static string Typed(string arg) {
        if (arg == null || !Regex.IsMatch(arg, @"^""(?:[^""\\]|\\[""\\nt])+""\z")) return null;
        return Regex.Replace(arg.Substring(1, arg.Length - 2), @"\\(.)", delegate(Match found) {
            string c = found.Groups[1].Value;
            return c == "n" ? "\n" : c == "t" ? "\t" : c;
        });
    }
    static bool CardNumber(string text) {
        foreach (Match found in Regex.Matches(text, @"(?<![0-9])[0-9](?:[ -]?[0-9]){12,18}(?![ -]?[0-9])")) {
            string digits = Regex.Replace(found.Value, "[^0-9]", "");
            int sum = 0;
            bool twice = false;
            for (int i = digits.Length - 1; i >= 0; i--, twice = !twice) {
                int value = (digits[i] - '0') * (twice ? 2 : 1);
                sum += value > 9 ? value - 9 : value;
            }
            if (sum % 10 == 0) return true;
        }
        return false;
    }
    // Any language. Not: marks that no one can see, what looks like a key or a card number, and the programs that run typed commands.
    // The same checks are in planner.ts. Validate the literal before constructing the consent prompt. Never echo rejected text.
    static bool MayTypeLiteral(string arg) {
        string text = Typed(arg);
        if (text == null || text.Length > 1000 || text.Trim() == "") return false;
        text = Regex.Replace(text, @"[\n\t\u200c\u200d]", " ");
        for (int i = 0; i < text.Length; i++) {
            var category = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(text, i);
            if (Char.IsSurrogatePair(text, i)) i++;
            if (category == System.Globalization.UnicodeCategory.Control || category == System.Globalization.UnicodeCategory.Format
                || category == System.Globalization.UnicodeCategory.Surrogate || category == System.Globalization.UnicodeCategory.PrivateUse
                || category == System.Globalization.UnicodeCategory.LineSeparator || category == System.Globalization.UnicodeCategory.ParagraphSeparator) return false;
        }
        string joined = Regex.Replace(Typed(arg), @"[\u200c\u200d]", "").Normalize(NormalizationForm.FormKC);
        if (Regex.IsMatch(joined, @"(?<![a-zA-Z0-9])(?:(?:sk-|gsk_|AIza|gh[pousr]_|github_pat_|xox[baprs]-|glpat-|npm_|hf_|xai-|pypi-|[rs]k_(?:live|test)_|whsec_)[A-Za-z0-9_-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})"
            + @"|[A-Za-z0-9]{24}|(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[a-zA-Z])(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{24,}")) return false;
        return !CardNumber(joined) && !Regex.IsMatch(joined, @"(?<![A-Za-z0-9_])(?:powershell|cmd|regedit)(?![A-Za-z0-9_])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    static bool Breaks(string arg) { string text = Typed(arg); return text != null && text.IndexOfAny(new [] { '\n', '\t' }) >= 0; }
    internal static int ReviewTarget(int asked, string op, Target target, string arg) {
        Require(target != null && !target.withheld && !Withhold(target.label));
        Require(Editor(target) || !String.IsNullOrWhiteSpace(target.label));
        Require((op != "type" && op != "press") || (Editor(target) && target.focused));
        // In a text field a tab leaves it, and the rest would land somewhere else.
        Require(op != "type" || MayTypeLiteral(arg) && (target.kind == "document" || Typed(arg).IndexOf('\t') < 0));
        return Stricter(asked, Level(op, target, arg));
    }
    static bool Sensitive(string name) {
        return HasTerms(Readings(name), false) || Regex.IsMatch(Bare(name), @"password|passkey|credential|sign[ -]?in|security|\b(?:pay|buy|send money|wire funds|banking)\b|payment|purchase|checkout|transfer|永久|付款|支付|登录|密码|安全",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    // Full auto only leaves out the countdown of an ordinary step. What needs F8 there needs it here, and so does every step in a window
    // about money or signing in, on a control with such a name, and while a name in the window speaks to the model.
    internal static int FullTargetMinimum(int asked, string op, Target target, string arg, bool spoken) {
        if (ReviewTarget(Run, op, target, arg) == Key || spoken || Sensitive(app ?? "") || Sensitive(target.label)) return Key;
        return Stricter(asked, Run);
    }
    internal static bool InSystemInstall(string file, string system, string programFiles) {
        if (String.IsNullOrEmpty(file) || String.IsNullOrEmpty(system) || String.IsNullOrEmpty(programFiles)) return false;
        if (String.Equals(file, Path.Combine(system, "notepad.exe"), StringComparison.OrdinalIgnoreCase)) return true;
        string prefix = Path.Combine(programFiles, "WindowsApps") + Path.DirectorySeparatorChar;
        if (!file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
        return Regex.IsMatch(file.Substring(prefix.Length),
            @"^Microsoft\.(?:WindowsNotepad_[\d.]+_(?:x64|arm64|x86)__8wekyb3d8bbwe\\Notepad\\Notepad|WindowsCalculator_[\d.]+_(?:x64|arm64|x86)__8wekyb3d8bbwe\\CalculatorApp)\.exe\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    static bool VerifiedLocalProgram() {
        try {
            using (var process = System.Diagnostics.Process.GetProcessById(pid))
                return InSystemInstall(process.MainModule.FileName, Environment.SystemDirectory,
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles));
        } catch { return false; }
    }
    internal static bool Automatic(string op, Target t, string arg = "") { return !t.withheld && !Withhold(t.label) && Level(op, t, arg) == Run; }
}
