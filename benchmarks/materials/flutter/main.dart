import 'dart:js_interop';
import 'dart:ui' as ui;

import 'package:flutter/widgets.dart';

import 'scene.dart' as fixture;

@JS('materialsReady')
external set materialsReady(JSBoolean ready);

void main() {
  runApp(const Directionality(textDirection: TextDirection.ltr, child: _Study()));
  WidgetsBinding.instance.addPostFrameCallback((_) => materialsReady = true.toJS);
}

class _Study extends StatelessWidget {
  const _Study();

  @override
  Widget build(BuildContext context) {
    final params = Uri.base.queryParameters;
    final mode = params['mode'] ?? 'blur';
    final p = fixture.plate;
    const s = fixture.saturation;
    const r = .213 * (1-s), g = .715 * (1-s), b = .072 * (1-s);
    final tint = const ColoredBox(color: Color(fixture.color));
    return Stack(fit: StackFit.expand, children: [
      CustomPaint(painter: _Runs(fixture.background)),
      if (mode != 'plain')
        Positioned(left: p[0], top: p[1], width: p[2], height: p[3],
          child: ClipRRect(
            borderRadius: BorderRadius.circular(p[4]),
            child: mode == 'tint' ? tint : BackdropFilter(
              filter: ui.ImageFilter.compose(
                inner: ui.ImageFilter.blur(sigmaX: fixture.sigma, sigmaY: fixture.sigma, tileMode: TileMode.mirror),
                outer: const ui.ColorFilter.matrix([
                  r+s, g, b, 0, 0, r, g+s, b, 0, 0, r, g, b+s, 0, 0, 0, 0, 0, 1, 0
                ]),
              ),
              child: tint,
            ),
          ),
        ),
      CustomPaint(painter: _Runs(fixture.foreground)),
    ]);
  }
}

class _Runs extends CustomPainter {
  _Runs(this.runs);
  final List<List<num>> runs;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..isAntiAlias = false;
    for (final run in runs) {
      paint.color = Color(run[4].toInt());
      canvas.drawRect(Rect.fromLTWH(run[0].toDouble(), run[1].toDouble(),
          run[2].toDouble(), run[3].toDouble()), paint);
    }
  }

  @override
  bool shouldRepaint(_Runs oldDelegate) => runs != oldDelegate.runs;
}
