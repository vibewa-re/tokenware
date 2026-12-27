//! The tray icon, in colour or as a plain T.

use rune::TrayIcon;

pub fn tray(monochrome: bool) -> TrayIcon {
    if monochrome {
        plain()
    } else {
        TrayIcon::from_png_resized(include_bytes!("../icons/128x128@2x.png"), 64)
            .expect("the icon is a PNG")
    }
}

/// A white T without the tile behind it. As a template it turns black where the taskbar or menu
/// bar is light, because white wouldn't show there.
fn plain() -> TrayIcon {
    /// The size it's shown at on most screens. The T is drawn on this grid to stay sharp.
    const GRID: u32 = 16;
    const SCALE: u32 = 4;
    const SIDE: u32 = GRID * SCALE;
    let pixels = (0..SIDE * SIDE)
        .flat_map(|i| {
            let (x, y) = (i % SIDE / SCALE, i / SIDE / SCALE);
            let bar = (2..13).contains(&x) && (1..4).contains(&y);
            let stem = (6..9).contains(&x) && (1..15).contains(&y);
            [255, 255, 255, if bar || stem { 255 } else { 0 }]
        })
        .collect();
    TrayIcon::rgba(SIDE, SIDE, pixels).template(true)
}
