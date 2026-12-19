// Synthetic inputs only. This executable has its own entry point and no production installer flow.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace Bcosn.Setup {
    internal sealed class TestRegistration : IRegistration {
        public string Value;
        public bool Fail;
        public string Read() { return Value; }
        public void Set(string path) {
            Value = path;
            if (Fail) throw new IOException("Simulated registration failure");
        }
        public void Undo(string expected) {
            if (Value == expected) Value = null;
        }
    }
    internal static class InstallerTests {
        static void Assert(bool success, string check) {
            if (!success) throw new Exception("Check failed: " + check);
        }
        static void Reject(Action run) {
            bool rejected = false;
            try { run(); } catch (InvalidOperationException) { rejected = true; }
            catch (IOException) { rejected = true; }
            Assert(rejected, "unsafe change must be refused");
        }
        [STAThread]
        public static int Main(string[] args) {
            if (args.Length != 2 || !File.Exists("test-sandbox")) return 2;
            Thread.CurrentThread.CurrentUICulture = CultureInfo.GetCultureInfo(args[1]);
            var payload = Program.GetPayload();
            string scenario = args[0];
            if (scenario == "preview") {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var surface = new Panel())
                using (var form = new SetupWindow(payload)) {
                    // An unshown top-level window has uncreated child controls.
                    // A child form backed by an off-screen panel can lay out all
                    // controls without activating a real desktop window.
                    var size = form.ClientSize;
                    form.TopLevel = false;
                    form.FormBorderStyle = FormBorderStyle.None;
                    form.ClientSize = surface.Size = size;
                    surface.Controls.Add(form);
                    surface.CreateControl();
                    form.Visible = true;
                    form.CreateControl();
                    foreach (string view in new[] { "start", "finish" }) {
                        if (view == "finish") form.Finished(true);
                        form.PerformLayout();
                        foreach (Control control in form.Controls) {
                            if (control.Visible) control.CreateControl();
                        }
                        using (var shot = new Bitmap(form.Width, form.Height)) {
                            form.DrawToBitmap(shot, new Rectangle(0,0,shot.Width,shot.Height));
                            shot.Save(view + "-" + args[1] + ".png", ImageFormat.Png);
                            int text = 0, button = 0;
                            for(int y=0; y<shot.Height; y+=3)
                                for(int x=0; x<shot.Width; x+=3) {
                                    if(shot.GetPixel(x,y).GetBrightness() > 0.65f) continue;
                                    if(y > shot.Height * 0.17 && y < shot.Height * 0.76) text++;
                                    if(y > shot.Height * 0.84 && x > shot.Width/2) button++;
                                }
                            Assert(text > 125 && button > 500, "drawn body and action button");
                        }
                    }
                }
                return 0;
            }
            var docs = Path.GetFullPath("资料 User");
            var home = Path.GetFullPath("agent");
            var directory = Path.Combine(docs, "Codex", "FirefoxControl", "desktop", Info.Version);
            var manifest = Path.Combine(directory, Info.NativeName + ".json");
            var config = Path.Combine(home, "config.toml");
            var reg = new TestRegistration();
            var old = File.Exists(config) ? File.ReadAllBytes(config) : null;
            Func<InstallPlan> prepare = () => new InstallPlan(docs, home, scenario != "skip", payload, reg);
            if (scenario == "registration") reg.Value = "unrelated.json";
            if (scenario == "reject" || scenario == "registration") {
                Reject(() => prepare().Apply());
                Assert(!File.Exists(manifest), "no new manifest");
                Assert(reg.Value == (scenario == "registration" ? "unrelated.json" : null), "registration retained");
                return 0;
            }
            var plan = prepare();
            if (scenario == "changed") {
                File.AppendAllText(config, "\n# updated concurrently");
                Reject(plan.Apply);
                Assert(!File.Exists(plan.XpiPath) && !File.Exists(manifest), "no partial installation");
                return 0;
            }
            if (scenario == "rollback") {
                reg.Fail = true;
                Reject(plan.Apply);
                Assert(reg.Value == null, "registration rolled back");
                Assert(old == null ? !File.Exists(config) : File.ReadAllBytes(config).SequenceEqual(old), "file rollback");
                Assert(!Directory.EnumerateFiles(directory).Any(), "temporary files removed");
                return 0;
            }
            plan.Apply();
            Assert(reg.Value == manifest, "manifest path");
            Assert(File.ReadAllBytes(plan.XpiPath).SequenceEqual(payload.Xpi), "extension bytes");
            Assert(File.ReadAllBytes(Path.Combine(directory,"firefox-codex.exe")).SequenceEqual(payload.Host), "host bytes");
            var second = prepare();
            Assert(second.Count == 0, "idempotent reinstall");
            second.Apply();
            return 0;
        }
    }
}
