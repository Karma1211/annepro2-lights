// Draws the app icon (1024 px): the keyboard in a dark room, lit in the Galaxy colors.
// Run by build.sh: icon <out.png>
import Cocoa

let size = 1024.0
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let g = NSGraphicsContext.current!.cgContext

func rgb(_ hex: Int, _ a: Double = 1) -> CGColor { CGColor(srgbRed: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255, alpha: a) }
func rounded(_ r: CGRect, _ radius: Double) -> CGPath { CGPath(roundedRect: r, cornerWidth: radius, cornerHeight: radius, transform: nil) }
// blue to purple to pink, left to right
func light(_ t: Double) -> CGColor {
    let stops: [(Double, Double, Double)] = [(0, 48, 255), (90, 0, 214), (180, 77, 255), (255, 46, 154)]
    let x = min(max(t, 0), 0.9999) * 3, i = Int(x), f = x - Double(i), a = stops[i], b = stops[i + 1]
    return CGColor(srgbRed: (a.0 + (b.0 - a.0) * f) / 255, green: (a.1 + (b.1 - a.1) * f) / 255, blue: (a.2 + (b.2 - a.2) * f) / 255, alpha: 1)
}

// the tile: the usual Mac icon shape
let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
g.saveGState()
g.setShadow(offset: CGSize(width: 0, height: -12), blur: 28, color: rgb(0x000000, 0.45))
g.addPath(rounded(tile, 186)); g.setFillColor(rgb(0x0c0c0e)); g.fillPath()
g.restoreGState()
g.saveGState()
g.addPath(rounded(tile, 186)); g.clip()
g.drawLinearGradient(CGGradient(colorsSpace: nil, colors: [rgb(0x1b1b1f), rgb(0x09090a)] as CFArray, locations: [0, 1])!, start: CGPoint(x: 0, y: 924), end: CGPoint(x: 0, y: 100), options: [])

// the keyboard: three rows, the bottom one with a space bar
let u = 104.0, gap = 14.0, left = 512 - (6 * u + 5 * gap) / 2, top = 512 + (3 * u + 2 * gap) / 2
var keys: [CGRect] = []
for row in 0..<2 { for col in 0..<6 { keys.append(CGRect(x: left + Double(col) * (u + gap), y: top - Double(row + 1) * u - Double(row) * gap, width: u, height: u)) } }
let y3 = top - 3 * u - 2 * gap
keys.append(CGRect(x: left, y: y3, width: u, height: u))
keys.append(CGRect(x: left + u + gap, y: y3, width: 4 * u + 3 * gap, height: u))
keys.append(CGRect(x: left + 5 * (u + gap), y: y3, width: u, height: u))
// the light on the desk, then the light around each key, then the caps
for pass in 0..<2 {
    for k in keys {
        let c = light((k.midX - left) / (6 * u + 5 * gap))
        g.saveGState()
        g.setShadow(offset: .zero, blur: pass == 0 ? 120 : 26, color: c.copy(alpha: pass == 0 ? 0.55 : 0.95))
        g.addPath(rounded(k.insetBy(dx: 2, dy: 2), 24)); g.setFillColor(c); g.fillPath()
        g.restoreGState()
    }
}
for k in keys {
    let cap = k.insetBy(dx: 7, dy: 7)
    g.saveGState()
    g.addPath(rounded(cap, 20)); g.clip()
    g.drawLinearGradient(CGGradient(colorsSpace: nil, colors: [rgb(0x2b2c32), rgb(0x1a1b1f)] as CFArray, locations: [0, 1])!, start: CGPoint(x: 0, y: cap.maxY), end: CGPoint(x: 0, y: cap.minY), options: [])
    g.restoreGState()
}
g.restoreGState()
// a hairline of light on the tile's edge
g.addPath(rounded(tile.insetBy(dx: 1.5, dy: 1.5), 185)); g.setStrokeColor(rgb(0xffffff, 0.08)); g.setLineWidth(3); g.strokePath()

try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
