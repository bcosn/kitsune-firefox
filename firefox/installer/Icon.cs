// Render the project's tab and terminal mark into a multi-resolution Windows icon.
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

internal static class IconBuilder {
    private static byte[] Render(int size) {
        using (var image = new Bitmap(size, size, PixelFormat.Format32bppArgb))
        using (var graph = Graphics.FromImage(image))
        using (var fill = new SolidBrush(Color.FromArgb(22, 32, 42)))
        using (var white = new Pen(Color.White, 1.8f))
        using (var mint = new Pen(Color.FromArgb(129, 238, 194), 1.8f))
        using (var box = new GraphicsPath())
        using (var tab = new GraphicsPath())
        using (var data = new MemoryStream()) {
            graph.SmoothingMode = SmoothingMode.AntiAlias;
            graph.ScaleTransform(size/32f, size/32f);
            box.AddArc(0,0,14,14,180,90);
            box.AddArc(18,0,14,14,270,90);
            box.AddArc(18,18,14,14,0,90);
            box.AddArc(0,18,14,14,90,90);
            box.CloseFigure();
            graph.FillPath(fill, box);
            white.StartCap = white.EndCap = mint.StartCap = mint.EndCap = LineCap.Round;
            mint.LineJoin = LineJoin.Round;
            tab.AddArc(5.5f, 8.5f, 9, 9, 180, 90);
            tab.AddArc(17.5f, 8.5f, 9, 9, 270, 90);
            tab.AddArc(17.5f, 17, 9, 9, 0, 90);
            tab.AddArc(5.5f, 17, 9, 9, 90, 90);
            tab.CloseFigure();
            graph.DrawPath(white, tab);
            graph.DrawLine(white, 10.5f, 5, 21.5f, 5);
            graph.DrawLines(mint, new[]{ new PointF(11,14),new PointF(14,17),new PointF(11,20) });
            graph.DrawLine(mint, 17, 20, 21, 20);
            image.Save(data, ImageFormat.Png);
            return data.ToArray();
        }
    }
    public static void Main(string[] args) {
        int[] sizes = {16,24,32,48,64,128,256};
        var frames = System.Array.ConvertAll(sizes, Render);
        using (var writer = new BinaryWriter(File.Create(args[0]))) {
            writer.Write((ushort)0); writer.Write((ushort)1); writer.Write((ushort)sizes.Length);
            int offset = 6 + 16*sizes.Length;
            for (int i=0; i < sizes.Length; ++i) {
                writer.Write((byte)sizes[i]); writer.Write((byte)sizes[i]); writer.Write((ushort)0);
                writer.Write((ushort)1); writer.Write((ushort)32);
                writer.Write(frames[i].Length); writer.Write(offset);
                offset += frames[i].Length;
            }
            foreach (var frame in frames) writer.Write(frame);
        }
    }
}
