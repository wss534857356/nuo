use super::Glyphs;

fn board() -> Glyphs {
    Glyphs::new(include_bytes!("../../fonts/board/Board.ttf").to_vec()).unwrap()
}

#[test]
fn exact_han_advance_and_complete_ellipsis() {
    let mut g = board();
    assert_eq!(g.measure("设计稿", 16.).unwrap(), 48.);
    assert_eq!(g.cached(), 0);
    let full = g.render("设计稿", 16., 48, u32::MAX).unwrap();
    assert_eq!((g.width(), g.height()), (52, 30));
    assert_eq!(full, g.render("设计稿", 16., 99, u32::MAX).unwrap());
    let short = g.render("设计稿评审", 16., 48, u32::MAX).unwrap();
    assert_ne!(short, full);
    assert_eq!(short, g.render("设计…", 16., 48, u32::MAX).unwrap());
    for width in [0, 15] {
        let blank = g.render("设计", 16., width, u32::MAX).unwrap();
        assert_eq!(g.width(), 4);
        assert!(blank.iter().all(|v| *v == 0));
    }
}

#[test]
fn distinct_centered_han_outlines_and_straight_alpha() {
    let mut g = board();
    let pixels = g.render("中", 32., 32, 0x426fb180).unwrap();
    assert_eq!(pixels.len() as u32, g.width() * g.height() * 4);
    let mut ys = vec![];
    let mut edge = false;
    for (i, p) in pixels.chunks_exact(4).enumerate() {
        if p[3] == 0 {
            continue;
        }
        assert_eq!(p[..3], [0x42, 0x6f, 0xb1]);
        assert!(p[3] <= 0x80);
        edge |= p[3] < 0x80;
        ys.push(i as u32 / g.width());
    }
    assert!(edge);
    assert!(ys.len() > 100);
    let center = ys[0] + ys.last().unwrap() + 1;
    assert!(center.abs_diff(g.height()) <= 2);
    assert_ne!(pixels, g.render("文", 32., 32, 0x426fb180).unwrap());
}

#[test]
fn missing_cluster_is_one_visible_fallback() {
    let mut g = board();
    let missing = g.render("👩‍💻", 20., 120, u32::MAX).unwrap();
    assert!(missing.iter().any(|v| *v != 0));
    assert_eq!(missing, g.render("□", 20., 120, u32::MAX).unwrap());
    assert_eq!(
        g.measure("A\u{fe0f}", 16.).unwrap(),
        g.measure("A", 16.).unwrap()
    );
    assert_eq!(
        g.measure("一\r\n二", 16.).unwrap(),
        g.measure("一 二", 16.).unwrap()
    );
}

#[test]
fn reuses_masks_across_runs_and_colors_but_not_sizes() {
    let mut g = board();
    let original = g.render("A甲A", 15.5, 100, 0x87bc53ff).unwrap();
    assert_eq!(g.cached(), 2);
    g.render("甲A", 15.5, 100, 0x0123abcd).unwrap();
    assert_eq!(g.cached(), 2);
    g.render("A", 16., 100, 0x0123abcd).unwrap();
    assert_eq!(g.cached(), 3);
    assert_eq!(original, g.render("A甲A", 15.5, 100, 0x87bc53ff).unwrap());
    assert_eq!(g.cached(), 3);
}

#[test]
fn latin_pair_kerning_affects_both_advance_and_fit() {
    let mut g = Glyphs::new(include_bytes!("../../fonts/Inter-Regular.ttf").to_vec()).unwrap();
    let pair = g.measure("AV", 48.).unwrap();
    let separate = g.measure("A", 48.).unwrap() + g.measure("V", 48.).unwrap();
    assert!(pair.ceil() < separate);
    let pixels = g.render("AV", 48., pair.ceil() as u32, u32::MAX).unwrap();
    assert_eq!(g.width(), pair.ceil() as u32 + 4);
    assert_eq!(pixels, g.render("AV", 48., 200, u32::MAX).unwrap());
}

#[test]
fn oversized_or_invalid_input_leaves_last_dimensions_intact() {
    assert!(Glyphs::new(vec![0; 8]).is_err());
    let mut g = board();
    let blank = g.render("", 20., 300, u32::MAX).unwrap();
    assert!(blank.iter().all(|b| *b == 0));
    assert!(g.render("x", 0., 25, 0).is_err());
    assert!(g.measure("x", f32::NAN).is_err());
    assert!(g.render("x", 12., 8192, 0).is_err());
    assert_eq!((g.width(), g.height()), (4, 36));
}
