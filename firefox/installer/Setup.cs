// Signed add-on delivery stays separate from Firefox's own install consent.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;
using static Bcosn.Setup.Info;

[assembly: AssemblyTitle("Bcosn Tab Control for Firefox")]
[assembly: AssemblyDescription("Firefox Control installer for Windows x64")]
[assembly: AssemblyVersion("0.12.0.0")]
[assembly: AssemblyFileVersion("0.12.0.0")]
[assembly: AssemblyProduct("Bcosn Tab Control")]
[assembly: AssemblyCompany("bcosn")]

namespace Bcosn.Setup {
    internal static class Program {
        private static byte[] ReadAsset(string name, string hash) {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (var data = new MemoryStream()) {
                Check(s != null, "Installer component missing.", "安装包缺少文件。");
                s.CopyTo(data);
                byte[] bytes = data.ToArray();
                Check(Hash(bytes) == hash, "Installer integrity check failed. Download a fresh copy.",
                    "安装包完整性校验失败，请重新下载。");
                return bytes;
            }
        }
        internal static Payload GetPayload() {
            return new Payload(ReadAsset("host", BuildData.HostHash),
                ReadAsset("extension", BuildData.XpiHash), ReadAsset("licenses", BuildData.NoticesHash));
        }
        internal static string Home() {
            string home = Environment.GetEnvironmentVariable("CODEX_HOME");
            if (String.IsNullOrWhiteSpace(home)) home = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");
            return home;
        }
        [STAThread]
        private static int Main(string[] args) {
            if (args.Length == 1 && args[0] == "--verify") {
                try { GetPayload(); return 0; } catch { return 2; }
            }
            if (args.Length != 0) return 3;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
                bool unique;
                using (var mutex = new Mutex(true, @"Local\Bcosn.FirefoxControl.0.12.0.Setup", out unique)) {
                    Check(unique, "An installer is already running.", "安装程序已在运行。");
                    using (var form = new SetupWindow(GetPayload())) Application.Run(form);
                }
                return 0;
            } catch (Exception e) {
                MessageBox.Show(e.Message, "Bcosn Tab Control", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }
    }

    internal sealed class SetupWindow : Form {
        readonly Payload payload;
        readonly float scale;
        readonly CheckBox configure;
        readonly Button primary, secondary;
        readonly Label headline, description, detail1, detail2, detail3, note;
        readonly Color ink = Color.FromArgb(24, 32, 41), muted = Color.FromArgb(77, 88, 103);
        readonly Color accent = Color.FromArgb(0, 105, 85);
        readonly string family = Zh ? "Microsoft YaHei UI" : "Segoe UI";
        string installed;

        private int Px(float value) { return (int)Math.Round(value * scale); }
        private T Add<T>(T element, int x, int y, int w, int h, float size, bool bold = false) where T : Control {
            element.SetBounds(Px(x), Px(y), Px(w), Px(h));
            element.Font = new Font(family, Px(size), bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel);
            element.ForeColor = ink;
            Controls.Add(element);
            return element;
        }
        private Label Row(int y, int i, string text) {
            var num = Add(new Label { Text = i.ToString("00"), TextAlign = ContentAlignment.MiddleLeft },
                32, y, 34, 30, 13, true);
            num.ForeColor = accent;
            return Add(new Label { Text = text, TextAlign = ContentAlignment.MiddleLeft }, 65, y, 464, 30, 14);
        }
        private Button ActionButton(string text, int x, int width, bool filled) {
            var b = Add(new Button { Text = text, FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand }, x, 396, width, 41, 14, true);
            b.BackColor = filled ? ink : Color.White;
            b.ForeColor = filled ? Color.White : ink;
            b.FlatAppearance.BorderColor = Color.FromArgb(205, 213, 219);
            b.FlatAppearance.BorderSize = filled ? 0 : 1;
            return b;
        }

        internal SetupWindow(Payload content) {
            payload = content;
            using (var g = CreateGraphics()) scale = g.DpiX / 96f;
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(Px(560), Px(460));
            Text = L("Firefox Control setup", "Firefox Control 安装");
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            BackColor = Color.White;
            StartPosition = FormStartPosition.CenterScreen;
            Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
            var mark = new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom };
            Add(mark, 31, 27, 34, 34, 12);
            Add(new Label { Text = "Bcosn Tab Control", TextAlign = ContentAlignment.MiddleLeft }, 77, 27, 230, 34, 16, true);
            Add(new Label { Text = "Windows x64    /    " + Info.Version, TextAlign = ContentAlignment.MiddleRight },
                312, 27, 216, 34, 12).ForeColor = muted;
            headline = Add(new Label { Text = L("Connect Firefox to Codex", "连接 Firefox 与 Codex") }, 29, 83, 503, 43, 27, true);
            description = Add(new Label { Text = L("Install for this Windows account. Firefox will ask you to confirm the extension.",
                "仅安装到当前 Windows 账户。Firefox 将单独询问是否添加扩展。") }, 31, 130, 500, 48, 14);
            description.ForeColor = muted;
            detail1 = Row(182, 1, L("Install the local helper and register it with Firefox", "安装本机程序并注册 Firefox 通信组件"));
            detail2 = Row(216, 2, L("Save the Mozilla-signed extension on this computer", "保存经 Mozilla 签名的扩展安装文件"));
            detail3 = Row(250, 3, L("Review permissions in Firefox and select Add", "在 Firefox 中核对权限并点击「添加」"));
            configure = Add(new CheckBox {
                Text = L("Configure the Firefox tools in Codex", "自动配置 Codex 中的 Firefox 工具"), Checked = true
            }, 32, 297, 491, 29, 14, true);
            note = Add(new Label(), 32, 331, 495, 55, 12);
            note.ForeColor = muted;
            primary = ActionButton(L("Install and open Firefox", "安装并打开 Firefox"), 304, 224, true);
            secondary = ActionButton(L("Cancel", "取消"), 158, 132, false);
            primary.Click += OnPrimary;
            secondary.Click += OnSecondary;
            configure.CheckedChanged += (s, e) => SetNote();
            SetNote();
            CancelButton = secondary;
            AcceptButton = primary;
        }

        private void SetNote() {
            note.Text = configure.Checked
                ? L("Updates only the managed Firefox entry in config.toml. Approved page data may reach your model provider via Codex.",
                    "仅更新 config.toml 中本项目管理的 Firefox 配置。你授权的网页内容可能通过 Codex 发送至模型服务。")
                : L("Codex configuration will stay unchanged. You will need to connect the helper manually.",
                    "保留现有 Codex 配置。之后需要手动连接本机程序。");
        }

        private static string Firefox() {
            foreach (var folder in new [] { Environment.SpecialFolder.ProgramFiles,
                        Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.LocalApplicationData }) {
                var path = Path.Combine(Environment.GetFolderPath(folder), "Mozilla Firefox", "firefox.exe");
                if (Path.IsPathRooted(path) && File.Exists(path)) return path;
            }
            foreach (var root in new[] { Registry.CurrentUser, Registry.LocalMachine }) {
                using (var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe")) {
                    var path = (key == null ? null : key.GetValue("") as string);
                    if (String.IsNullOrEmpty(path)) continue;
                    path = path.Trim('"');
                    if (Path.IsPathRooted(path) && !path.StartsWith(@"\\") &&
                        SamePath(Path.GetFileName(path), "firefox.exe") && File.Exists(path)) return path;
                }
            }
            return null;
        }

        private void OnPrimary(object sender, EventArgs e) {
            if (installed != null) { Close(); return; }
            primary.Enabled = secondary.Enabled = configure.Enabled = false;
            UseWaitCursor = true;
            try {
                var plan = new InstallPlan(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    Program.Home(), configure.Checked, payload, new UserRegistration());
                plan.Apply();
                installed = plan.XpiPath;
                bool opened = false;
                try {
                    string firefox = Firefox();
                    if (firefox != null && Hash(File.ReadAllBytes(installed)) == BuildData.XpiHash) {
                        using (var child = Process.Start(new ProcessStartInfo(firefox,
                            "-url \"" + new Uri(installed).AbsoluteUri + "\"") { UseShellExecute = false })) {
                            opened = child != null;
                        }
                    }
                } catch (Exception) { /* The user can install the verified local file from Add-ons Manager. */ }
                Finished(opened);
            } catch (Exception error) {
                MessageBox.Show(this, error.Message, L("Setup stopped", "安装已停止"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            } finally {
                UseWaitCursor = false;
                primary.Enabled = secondary.Enabled = true;
                configure.Enabled = installed == null;
            }
        }

        internal void Finished(bool opened) {
            headline.Text = L("Confirm in Firefox", "请在 Firefox 中确认");
            description.Text = opened
                ? L("The local helper is installed. Check Firefox for a prompt. If it did not appear, use the steps below.",
                    "本机程序已就绪。请在 Firefox 中确认添加扩展。没有提示时可按下面的步骤手动安装。")
                : L("The local helper is installed. Open your usual Firefox and add the local extension file.",
                    "本机程序已就绪。请打开日常使用的 Firefox，手动添加本地扩展文件。");
            detail1.Text = L("Open the folder below to find the XPI file", "点击下方「打开目录」，找到 XPI 文件");
            detail2.Text = L("Press Ctrl+Shift+A in Firefox and open the gear menu", "在 Firefox 按 Ctrl+Shift+A，点击齿轮");
            detail3.Text = L("Choose Install Add-on From File and select the XPI", "选择「从文件安装附加组件」，选取该 XPI");
            configure.Visible = false;
            Add(new Label { Text = Info.XpiName, TextAlign = ContentAlignment.MiddleLeft }, 32, 297, 490, 30, 14, true);
            note.Text = configure.Checked
                ? L("Restart Codex after adding the extension. Remove any temporary copy of the same add-on first.",
                    "如已临时载入同名扩展，请先移除临时副本。确认添加后，重启 Codex。")
                : L("Your Codex settings were left untouched. Remove any temporary copy first.",
                    "已保留原 Codex 设置。如有同名临时扩展，请先移除临时副本。");
            primary.Text = L("Done", "完成");
            secondary.Text = L("Open folder", "打开目录");
            CancelButton = primary;
        }
        private void OnSecondary(object sender, EventArgs e) {
            if (installed == null) { Close(); return; }
            try {
                Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"),
                    "/select,\"" + installed + "\"");
            } catch {
                MessageBox.Show(this, installed, Info.XpiName);
            }
        }
    }
}
