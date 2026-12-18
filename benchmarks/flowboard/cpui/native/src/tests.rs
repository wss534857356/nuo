use super::*;
use serde_json::{Value, json};

#[test]
fn opaque_rgba_and_image_channels() {
    let mut surface = Raster::new(100, 60, 100., 60., true).unwrap();
    surface.asset(1, 1, 1, &[17, 231, 150, 255]).unwrap();
    let frame = json!({"nodes":[
        {"kind":"box","token":1,"x":10,"y":5,"width":50,"height":25,"background":"#F3228A"},
        {"kind":"image","token":2,"asset":1,"x":60,"y":5,"width":10,"height":10}
    ]});
    surface.draw(&frame.to_string(), "").unwrap();
    assert_eq!(surface.device.rgba[0].to_le_bytes(), [227, 235, 231, 255]);
    assert_eq!(
        surface.device.rgba[9 * 100 + 12].to_le_bytes(),
        [243, 34, 138, 255]
    );
    assert_eq!(
        surface.device.rgba[9 * 100 + 64].to_le_bytes(),
        [17, 231, 150, 255]
    );
}

#[test]
fn invalid_packets_do_not_publish_any_pixels() {
    let mut surface = Raster::new(120, 80, 120., 80., true).unwrap();
    assert!(surface.asset(0, 1, 1, &[0; 4]).is_err());
    assert!(surface.asset(1, 1, 1, &[0; 3]).is_err());
    let good = json!({"nodes":[
      {"kind":"path","token":5,"x":0,"y":0,"width":120,"height":80,"d":"M3 4V10H9M4 9A8.5 8.5 0 1 1 5 17","strokeWidth":2}
    ]});
    surface.draw(&good.to_string(), "").unwrap();
    let baseline = surface.device.rgba.clone();
    let bad = json!({"tokens":[],"dx":0,"dy":0,"paths":[{"token":5,"d":"bad path"}]});
    assert!(surface.draw("", &bad.to_string()).is_err());
    assert_eq!(surface.device.rgba, baseline);
    assert!(surface.draw("invalid json", "").is_err());
    assert_eq!(surface.device.rgba, baseline);
}

fn compare(w: f32, h: f32) {
    let mut incremental = Raster::new(1140, 740, w, h, true).unwrap();
    let mut full = Raster::new(1140, 740, w, h, false).unwrap();
    let mut nodes = vec![
        json!({"token":1,"kind":"box","x":0,"y":0,"width":w,"height":h,"background":"#F8FAF8"}),
        json!({"token":2,"kind":"path","x":0,"y":0,"width":w,"height":h,"color":"#557671","strokeWidth":2.5,
            "d":"M150 180 C210 180 255 270 350 270 M343 265 L350 270 L343 275"}),
        json!({"token":3,"kind":"path","x":0,"y":0,"width":w,"height":h,"color":"#C54E31","strokeWidth":2.5,
            "d":"M0 200 C130 210 390 250 900 210"}),
        json!({"token":4,"kind":"box","x":350,"y":220,"width":200,"height":100,"background":"#164E45",
            "shadow":"#133D352C","shadowY":7,"radius":24,"borderColor":"#E8C475","borderWidth":1.5}),
        json!({"token":5,"kind":"path","x":366,"y":248,"width":24,"height":24,"strokeWidth":1.9,
            "color":"#FFF4DB","d":"M4 4H20Q22 4 22 6V18Q22 20 20 20H4Q2 20 2 18V6Q2 4 4 4Z M2 9H22 M9 9V20"}),
        json!({"token":6,"kind":"text","x":400,"y":232,"width":100,"height":44,"asset":1,"text":"Test"}),
        json!({"token":7,"kind":"button","x":750,"y":35,"width":106,"height":44,"opacity":0.43,"background":"#108183",
            "color":"#ffffff","text":"Reset","asset":1,"icon":"M3 4V10H9M4 9A8.5 8.5 0 1 1 5 17"}),
    ];
    for i in 0..32 {
        nodes.push(json!({"token":i+100,"kind":"box","x":30.1+i as f32*22.8,"y":126.2+i as f32*7.7,
            "width":110,"height":45,"radius":15,"background":"#F0A3504F","borderColor":"#E877B391","borderWidth":1.5}));
    }
    let frame = json!({"nodes":nodes}).to_string();
    for raster in [&mut incremental, &mut full] {
        raster
            .asset(1, 100, 35, &[202, 12, 1, 128].repeat(3500))
            .unwrap();
        raster.draw(&frame, "").unwrap();
    }
    let original = full.device.rgba.clone();
    let mut culled = false;
    for (x, y) in [
        (1., 2.),
        (33.75, 12.5),
        (-110.25, -41.),
        (210., 51.),
        (-300., -200.),
        (1., 2.),
    ] {
        let before = incremental.device.rgba.clone();
        let d = format!(
            "M150 180 C210 180 255 270 {} {} M343 265 L350 270 L343 275",
            350. + x,
            270. + y
        );
        let packet =
            json!({"tokens":[4,5,6,99999],"dx":x,"dy":y,"paths":[{"token":2,"d":d}]}).to_string();
        full.draw("", &packet).unwrap();
        let stats: Value = serde_json::from_str(&incremental.draw("", &packet).unwrap()).unwrap();
        let [l, t, r, b]: [usize; 4] = serde_json::from_value(stats["dirty"].clone()).unwrap();
        let painted = stats["painted"].as_u64().unwrap();
        let total = stats["total"].as_u64().unwrap();
        assert!(painted > 0 && painted <= total);
        culled |= painted < total;
        for (i, &pixel) in incremental.device.rgba.iter().enumerate() {
            if !(l..r).contains(&(i % 1140)) || !(t..b).contains(&(i / 1140)) {
                assert_eq!(before[i], pixel, "outside damage at {i}");
            }
            if pixel != full.device.rgba[i] {
                panic!(
                    "mismatch at ({},{}) after ({x},{y}), width {w}, {stats}: {:08x} vs {:08x}",
                    i % 1140,
                    i / 1140,
                    pixel,
                    full.device.rgba[i]
                )
            }
        }
    }
    assert!(culled, "at least one move must skip off-region items");
    incremental.draw("", "").unwrap();
    assert_eq!(incremental.device.rgba, original);
}

#[test]
fn damage_matches_full_at_one_to_one() {
    compare(1140., 740.);
}

#[test]
fn damage_matches_full_with_contain_fit() {
    compare(4160., 1760.);
}
