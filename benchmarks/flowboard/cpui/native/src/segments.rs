//! Convert Flowboard's SVG stroke centerlines to target-pixel segments.
//! Zeno expands relative/shorthand commands and SVG arcs before subdivision.
use zeno::{Command, PathData, Point};

type P = [f64; 2];
type Segment = [f32; 4];
const TOLERANCE: f64 = 0.15;
const MAX_DEPTH: u8 = 16;
const MAX_SEGMENTS: usize = 4096;
const MAX_COMMANDS: usize = 4096;
const MAX_BYTES: usize = 64 * 1024;

fn mix(a: P, b: P, t: f64) -> P {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

// Test distance to the finite chord, including its end caps. Distance to an
// infinite line misses collinear overshoots and zero-length chord loops.
fn near(p: P, a: P, b: P) -> bool {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let length2 = dx * dx + dy * dy;
    let t = if length2 == 0.0 {
        0.0
    } else {
        (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2).clamp(0.0, 1.0)
    };
    let q = mix(a, b, t);
    let (x, y) = (p[0] - q[0], p[1] - q[1]);
    x * x + y * y <= TOLERANCE * TOLERANCE
}

fn line(out: &mut Vec<Segment>, a: P, b: P) -> Result<(), String> {
    let edge = [a[0] as f32, a[1] as f32, b[0] as f32, b[1] as f32];
    if edge[0] == edge[2] && edge[1] == edge[3] {
        return Ok(());
    }
    if out.len() >= MAX_SEGMENTS {
        return Err("SVG stroke exceeds the segment budget".into());
    }
    out.push(edge);
    Ok(())
}

fn cubic(out: &mut Vec<Segment>, [a, b, c, d]: [P; 4], depth: u8) -> Result<(), String> {
    // The curve stays in its control hull. Test against the actual f32
    // endpoints that reach the shader. At our coordinate limit the endpoint
    // rounding error is below 0.045 px.
    let lo = a.map(|v| v as f32 as f64);
    let hi = d.map(|v| v as f32 as f64);
    if near(b, lo, hi) && near(c, lo, hi) {
        return line(out, a, d);
    }
    if depth == MAX_DEPTH {
        return Err("SVG stroke cannot meet the flatness tolerance".into());
    }
    let ab = mix(a, b, 0.5);
    let bc = mix(b, c, 0.5);
    let cd = mix(c, d, 0.5);
    let abc = mix(ab, bc, 0.5);
    let bcd = mix(bc, cd, 0.5);
    let middle = mix(abc, bcd, 0.5);
    cubic(out, [a, ab, abc, middle], depth + 1)?;
    cubic(out, [middle, bcd, cd, d], depth + 1)
}

pub(super) fn flatten(d: &str, origin: (f32, f32), zoom: f32) -> Result<Vec<[f32; 4]>, String> {
    if d.is_empty() || d.len() > MAX_BYTES {
        return Err("Empty or oversized SVG stroke".into());
    }
    if !origin.0.is_finite() || !origin.1.is_finite() || !zoom.is_finite() || zoom <= 0.0 {
        return Err("Invalid stroke transform".into());
    }
    zeno::validate_svg(d).map_err(|at| format!("Invalid SVG at {at}"))?;
    let project = |p: Point| -> Result<P, String> {
        let x = origin.0 + p.x * zoom;
        let y = origin.1 + p.y * zoom;
        if !x.is_finite() || !y.is_finite() || x.abs() > 1_000_000.0 || y.abs() > 1_000_000.0 {
            return Err("Invalid target-pixel path coordinate".into());
        }
        Ok([x as f64, y as f64])
    };

    let mut out = Vec::new();
    let mut first = [0.0; 2];
    let mut current = first;
    for (index, command) in d.commands().enumerate() {
        if index >= MAX_COMMANDS {
            return Err("SVG stroke exceeds the command budget".into());
        }
        if index == 0 && !matches!(command, Command::MoveTo(_)) {
            return Err("Expected SVG moveto".into());
        }
        let end = match command {
            Command::MoveTo(p) => {
                first = project(p)?;
                current = first;
                continue;
            }
            Command::Close => first,
            Command::LineTo(p) => project(p)?,
            Command::QuadTo(q, p) => {
                let q = project(q)?;
                let end = project(p)?;
                // Exact quadratic-to-cubic degree elevation.
                let a = mix(current, q, 2.0 / 3.0);
                let b = mix(end, q, 2.0 / 3.0);
                cubic(&mut out, [current, a, b, end], 0)?;
                current = end;
                continue;
            }
            Command::CurveTo(a, b, p) => {
                let end = project(p)?;
                cubic(&mut out, [current, project(a)?, project(b)?, end], 0)?;
                current = end;
                continue;
            }
        };
        line(&mut out, current, end)?;
        current = end;
    }
    if out.is_empty() {
        return Err("SVG stroke has no drawable segments".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn connected(edges: &[Segment]) {
        for pair in edges.windows(2) {
            assert_eq!(&pair[0][2..], &pair[1][..2]);
        }
    }

    #[test]
    fn moves_and_close_keep_the_arrow_separate() {
        let edges = flatten("M1 2H4V5Z M8 9L9 10L8 11", (1.0, -3.0), 2.0).unwrap();
        assert_eq!(
            edges,
            [
                [3., 1., 9., 1.],
                [9., 1., 9., 7.],
                [9., 7., 3., 1.],
                [17., 15., 19., 17.],
                [19., 17., 17., 19.],
            ]
        );
    }

    #[test]
    fn cubic_and_quadratic_stay_within_device_pixel_tolerance() {
        let d = "M0 0C0 80 100 -80 100 0Q150 120 200 0";
        let edges = flatten(d, (5., 11.), 1.).unwrap();
        connected(&edges);
        assert!(edges.len() > flatten(d, (5., 11.), 0.1).unwrap().len());
        for i in 0..=500 {
            let t = i as f64 / 500.;
            let u = 1. - t;
            let cubic = [
                5. + 100. * t * t * (3. * u + t),
                11. + 240. * u * t * (u - t),
            ];
            let quad = [105. + 100. * t, 11. + 240. * u * t];
            for p in [cubic, quad] {
                assert!(edges.iter().any(|&[x, y, r, b]| near(
                    p,
                    [x as f64, y as f64],
                    [r as f64, b as f64]
                )));
            }
        }
    }

    #[test]
    fn circular_arcs_and_reset_icon() {
        let edges = flatten("M10 0A10 10 0 0 1 0 10", (0., 0.), 2.).unwrap();
        assert!(edges.len() >= 4);
        connected(&edges);
        let last = edges.last().unwrap();
        assert!(last[2].abs() < 0.001 && (last[3] - 20.).abs() < 0.001);
        for [x, y, r, b] in edges {
            let radius = ((x + r) * 0.5).hypot((y + b) * 0.5);
            assert!((radius - 20.).abs() < 0.16);
        }
        let icon = flatten("M3 4V10H9M4 9A8.5 8.5 0 1 1 5 17", (0., 0.), 1.).unwrap();
        assert_eq!(icon[1], [3., 10., 9., 10.]);
        assert!((icon[2][0] - 4.).abs() < 0.001 && (icon[2][1] - 9.).abs() < 0.001);
    }

    #[test]
    fn loops_and_collinear_overshoot_are_not_discarded() {
        let looped = flatten("M0 0C30 0 0 30 0 0", (0., 0.), 1.).unwrap();
        connected(&looped);
        assert!(looped.len() > 4);
        let out = flatten("M0 0C40 0 -40 0 10 0", (0., 0.), 1.).unwrap();
        assert!(out.iter().any(|e| e[2] < 0.));
    }

    #[test]
    fn malformed_inputs_and_unbounded_work_are_rejected() {
        for d in ["", "M0 0", "M0 0L0 0Z", "M0 0Q1", "M0 0L2000000 0"] {
            assert!(flatten(d, (0., 0.), 1.).is_err(), "{d}");
        }
        assert!(flatten("M0 0L1 1", (f32::INFINITY, 0.), 1.).is_err());
        assert!(flatten("M0 0L1 1", (0., 0.), f32::NAN).is_err());
        assert!(flatten(&"M0 0L1 1".repeat(MAX_COMMANDS), (0., 0.), 1.).is_err());
        assert!(flatten(&"M0 0Q50 500 100 0".repeat(256), (0., 0.), 1.).is_err());
        assert!(flatten(&" ".repeat(MAX_BYTES + 1), (0., 0.), 1.).is_err());
    }
}
