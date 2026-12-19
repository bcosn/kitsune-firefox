// Current-user setup. All writes are planned before any changes are made.
// Nothing in this file opens a browser, downloads code or reads a Firefox profile.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace Bcosn.Setup {
    internal static class Info {
        internal const string Version = "0.12.0";
        internal const string ExtensionId = "kitsune-firefox@bcosn.github.io";
        internal const string NativeName = "io.github.bcosn.firefox_control_v3";
        internal const string Registration = @"Software\Mozilla\NativeMessagingHosts\" + NativeName;
        internal const string XpiName = "Firefox-Control-" + Version + ".xpi";
        internal static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        internal static readonly bool Zh = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh";
        internal static string L(string en, string zh) { return Zh ? zh : en; }
        internal static string Hash(byte[] bytes) {
            using (var sha = SHA256.Create()) {
                return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
            }
        }
        internal static void Check(bool ok, string en, string zh) {
            if (!ok) throw new InvalidOperationException(L(en, zh));
        }
        internal static bool SamePath(string left, string right) {
            return String.Equals(left, right, StringComparison.OrdinalIgnoreCase);
        }
    }

    internal interface IRegistration {
        string Read();
        void Set(string path);
        void Undo(string expected);
    }

    internal sealed class UserRegistration : IRegistration {
        public string Read() {
            using (var root = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
            using (var key = root.OpenSubKey(Info.Registration)) {
                if (key == null) return null;
                var value = key.GetValue("", null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                Info.Check(value is string && key.GetValueKind("") == RegistryValueKind.String,
                    "The Firefox host registry entry is not recognized.", "无法识别已存在的 Firefox 主机注册项。");
                return (string)value;
            }
        }
        public void Set(string path) {
            using (var root = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64))
            using (var key = root.CreateSubKey(Info.Registration)) {
                Info.Check(key.GetValue("") == null, "The host registration changed. Try again.", "主机注册项发生变化，请重试。");
                key.SetValue("", path, RegistryValueKind.String);
            }
        }
        public void Undo(string expected) {
            using (var root = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64)) {
                using (var key = root.OpenSubKey(Info.Registration, true)) {
                    if (key == null || !Info.SamePath(key.GetValue("") as string, expected)) return;
                    key.DeleteValue("", false);
                    if (key.ValueCount > 0 || key.SubKeyCount > 0) return;
                }
                root.DeleteSubKey(Info.Registration, false);
            }
        }
    }

    internal sealed class Payload {
        internal readonly byte[] Host, Xpi, Notices;
        internal Payload(byte[] host, byte[] xpi, byte[] notices) {
            Host = host; Xpi = xpi; Notices = notices;
        }
    }

    internal static class ClientConfig {
        // Exact blocks used by this project's installers. Never rewrite unrelated TOML.
        internal static readonly string[] Tools = (
            "browser_tabs browser_snapshot browser_find browser_navigate browser_navigate_back " +
            "browser_wait_for browser_click browser_type browser_fill_form browser_press_key " +
            "browser_select_option browser_hover browser_take_screenshot browser_handle_dialog " +
            "browser_resume browser_ask_user firefox_start firefox_status browser_scroll browser_history " +
            "browser_open_tabs browser_read_tabs browser_context").Split(' ');

        internal static string Block(string exe, int count) {
            var json = new JavaScriptSerializer();
            return "[mcp_servers.firefox]\ncommand = " + json.Serialize(exe) +
                "\nargs = [\"--mcp\"]\nenabled_tools = " + json.Serialize(Tools.Take(count).ToArray()) +
                "\ntool_timeout_sec = 135\n\n";
        }

        private static void EnsureManaged(bool ok) {
            Info.Check(ok, "Custom or ambiguous Firefox settings. Please keep your settings and turn off automatic Codex configuration.",
                "检测到自定义或无法识别的 Firefox 配置。请保留现有配置，取消勾选自动配置 Codex。");
        }

        internal static byte[] Update(byte[] input, string directory, out byte[] previous) {
            previous = null;
            string raw = Info.Utf8.GetString(input);
            string prefix = raw.StartsWith("\uFEFF", StringComparison.Ordinal) ? "\uFEFF" : "";
            string text = raw.Substring(prefix.Length);
            string block = Block(Path.Combine(directory, "firefox-codex.exe"), Tools.Length);
            string eol = text.Contains("\r\n") ? "\r\n" : "\n";
            string replacement = block.Replace("\n", eol);
            // Quoted tables, dotted assignments and inline tables require manual review.
            string plain = text.Replace("\"", "").Replace("'", "");
            EnsureManaged(!Regex.IsMatch(plain, @"(?mi)^[ \t]*(?:mcp_servers[ \t]*(?:=|\.[ \t]*firefox\b)|\[+[ \t]*mcp_servers[ \t]*\])"));
            var refs = Regex.Matches(plain, @"(?mi)^[ \t]*\[+[ \t]*mcp_servers[ \t]*\.[ \t]*firefox\b");
            var blocks = Regex.Matches(text, @"(?ms)^\[mcp_servers\.firefox\][ \t]*\r?\n.*?(?=^[ \t]*\[|\z)");
            EnsureManaged(refs.Count == blocks.Count && blocks.Count <= 1);
            if (blocks.Count == 0) {
                string gap = text.Length == 0 ? "" : (text.EndsWith("\n", StringComparison.Ordinal) ? eol : eol + eol);
                return Info.Utf8.GetBytes(prefix + text + gap + replacement);
            }
            var existing = blocks[0];
            string actual = existing.Value.Replace("\r\n", "\n").TrimEnd('\n');
            if (actual == block.TrimEnd('\n')) return input;
            // Don't replace a header-shaped string embedded in multiline text.
            string before = text.Substring(0, existing.Index);
            EnsureManaged(!before.Contains("\"\"\"") && !before.Contains("'''"));
            var desktop = Directory.GetParent(directory).FullName;
            var legacy = new[] {
                Block(Path.Combine(desktop, "firefox-codex.exe"), 20),
                Block(Path.Combine(Directory.GetParent(desktop).FullName, "firefox-codex.exe"), 18)
            };
            EnsureManaged(legacy.Any(s => s.TrimEnd('\n') == actual));
            previous = Info.Utf8.GetBytes(existing.Value);
            return Info.Utf8.GetBytes(prefix + before + replacement + text.Substring(existing.Index + existing.Length));
        }
    }

    internal sealed class InstallPlan {
        readonly string directory, configDirectory, manifest;
        readonly IRegistration registry;
        readonly List<Change> changes = new List<Change>();
        readonly string initial;
        internal readonly string XpiPath;
        internal int Count { get { return changes.Count + (initial == null ? 1 : 0); } }

        private sealed class Change {
            internal string FileName;
            internal byte[] Before, After;
        }

        private static void Regular(string path) {
            if (!File.Exists(path) && !Directory.Exists(path)) return;
            Info.Check((File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0,
                "An installation path is a link. No changes made.", "安装路径包含链接，已停止。");
        }

        private static byte[] Read(string file) {
            Regular(file);
            if (!File.Exists(file)) return null;
            Info.Check(new FileInfo(file).Length <= 16777216, "Unexpected file size.", "已有文件过大，已停止。");
            return File.ReadAllBytes(file);
        }
        private static bool Equal(byte[] a, byte[] b) {
            return a == b || (a != null && b != null && a.SequenceEqual(b));
        }
        private void Add(string file, byte[] content, byte[] original = null) {
            byte[] existing = Read(file);
            if (Equal(content, existing)) return;
            Info.Check(Equal(existing, original), "A different file already exists. Left untouched. " + Path.GetFileName(file),
                "发现同名文件，已保留原件并停止。 " + Path.GetFileName(file));
            changes.Add(new Change { FileName = file, Before = existing, After = content });
        }
        private static bool KnownManifest(byte[] content, string exe) {
            if (content == null) return false;
            var data = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Info.Utf8.GetString(content));
            if (data == null || !new[] { "name", "path", "type", "allowed_extensions" }.All(data.ContainsKey)) return false;
            var ids = data["allowed_extensions"] as System.Collections.IEnumerable;
            return (string)data["name"] == Info.NativeName && (string)data["type"] == "stdio" &&
                Info.SamePath(data["path"] as string, exe) && ids != null &&
                ids.Cast<object>().SequenceEqual(new object[] { Info.ExtensionId });
        }

        internal InstallPlan(string documents, string home, bool configure, Payload payload, IRegistration registration) {
            Info.Check(!String.IsNullOrEmpty(documents) && Path.IsPathRooted(documents), "Documents folder unavailable.", "找不到文档目录。");
            string path = Path.GetFullPath(documents);
            foreach (string part in new[] { "Codex", "FirefoxControl", "desktop", Info.Version }) {
                path = Path.Combine(path, part);
                Regular(path);
            }
            directory = path;
            registry = registration;
            manifest = Path.Combine(directory, Info.NativeName + ".json");
            initial = registry.Read();
            Info.Check(initial == null || Info.SamePath(initial, manifest),
                "Another Firefox host owns this registration. Left untouched.", "此注册项已被其他程序占用，已保留原项。");
            var exe = Path.Combine(directory, "firefox-codex.exe");
            XpiPath = Path.Combine(directory, Info.XpiName);
            Add(exe, payload.Host);
            Add(XpiPath, payload.Xpi);
            Add(Path.Combine(directory, "Firefox-Control-LICENSES.txt"), payload.Notices);
            if (!KnownManifest(Read(manifest), exe)) {
                var data = new { name = Info.NativeName, description = "Bcosn Tab Control for Firefox",
                    path = exe, type = "stdio", allowed_extensions = new[] { Info.ExtensionId } };
                Add(manifest, Info.Utf8.GetBytes(new JavaScriptSerializer().Serialize(data)));
            }
            if (!configure) return;
            Info.Check(!String.IsNullOrEmpty(home) && Path.IsPathRooted(home) && Directory.Exists(home),
                "Open Codex once first or turn off automatic configuration.", "请先启动一次 Codex，或取消勾选自动配置。");
            configDirectory = Path.GetFullPath(home);
            Regular(configDirectory);
            string config = Path.Combine(configDirectory, "config.toml");
            var original = Read(config);
            byte[] backup;
            var updated = ClientConfig.Update(original ?? new byte[0], directory, out backup);
            if (backup != null) Add(Path.Combine(directory, "previous-firefox-mcp.toml"), backup);
            Add(config, updated, original);
        }

        private static void Write(string file, byte[] expected, byte[] desired) {
            string folder = Path.GetDirectoryName(file);
            Regular(folder);
            Directory.CreateDirectory(folder);
            string staging = Path.Combine(folder, ".bcosn-" + Guid.NewGuid().ToString("N") + ".tmp");
            bool created = false;
            try {
                using (var stream = new FileStream(staging, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    created = true;
                    stream.Write(desired, 0, desired.Length);
                    stream.Flush(true);
                }
                Info.Check(Equal(expected, Read(file)), "File changed while installing. Please retry.", "文件在安装期间发生变化，请重试。");
                if (expected == null) File.Move(staging, file);
                else File.Replace(staging, file, null);
                created = false;
            } finally {
                if (created && File.Exists(staging)) File.Delete(staging);
            }
        }

        internal void Apply() {
            var completed = new Stack<Change>();
            bool registering = false;
            try {
                foreach (var change in changes) {
                    Write(change.FileName, change.Before, change.After);
                    completed.Push(change);
                    Info.Check(Equal(change.After, Read(change.FileName)), "File verification failed.", "安装文件校验失败。");
                }
                Info.Check(registry.Read() == initial, "Firefox registration changed.", "Firefox 主机注册项发生变化。");
                if (initial == null) {
                    registering = true;
                    registry.Set(manifest);
                }
                Info.Check(Info.SamePath(registry.Read(), manifest), "Host registration failed.", "本机程序注册失败。");
            } catch (Exception error) {
                bool clean = true;
                if (registering) try { registry.Undo(manifest); } catch { clean = false; }
                foreach (var change in completed) {
                    try {
                        if (!Equal(Read(change.FileName), change.After)) { clean = false; continue; }
                        if (change.Before == null) File.Delete(change.FileName);
                        else Write(change.FileName, change.After, change.Before);
                    } catch { clean = false; }
                }
                if (!clean) throw new IOException(Info.L("Rollback incomplete. Check the installation folder.",
                    "部分更改未能恢复，请检查安装目录。"), error);
                throw;
            }
        }
    }
}
