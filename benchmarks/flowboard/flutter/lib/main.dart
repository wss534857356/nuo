import 'dart:js_interop';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/widgets.dart';

@JS('renderBench')
external set renderBench(JSFunction callback);

@JS('__benchDone')
external void benchDone(int seq);

const _colors = [
  ui.Color(0xff317968),
  ui.Color(0xfff29c48),
  ui.Color(0xff6375ca),
  ui.Color(0xffcf4855),
];

void main() => runApp(const Directionality(
      textDirection: TextDirection.ltr,
      child: _Bench(),
    ));

class _Bench extends StatefulWidget {
  const _Bench();

  @override
  State<_Bench> createState() => _BenchState();
}

class _BenchState extends State<_Bench> {
  int _kind = 0;
  int _depth = 0;
  Int32List _data = Int32List(0);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      renderBench = _replace.toJS;
    });
  }

  // One outstanding call at a time. The client keeps its Int32Array immutable
  // until this frame is submitted. A callback does not imply GPU presentation.
  void _replace(int seq, int kind, int depth, JSInt32Array input) {
    final data = input.toDart;
    if (kind < 0 || kind > 3 || depth < 0 || data.length % 5 != 0) {
      throw ArgumentError('Invalid scene request');
    }
    setState(() {
      _kind = kind;
      _depth = depth;
      _data = data;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => benchDone(seq));
  }

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: const Color(0xffffffff),
      child: SizedBox.expand(child: _scene()),
    );
  }

  Widget? _scene() {
    if (_data.isEmpty) return null;
    if (_kind == 0) {
      return Stack(
        children: [
          for (int i = 0; i < _data.length; i += 5)
            Positioned(
              left: _data[i].toDouble(),
              top: _data[i + 1].toDouble(),
              width: _data[i + 2].toDouble(),
              height: _data[i + 3].toDouble(),
              child: ColoredBox(color: _colors[_data[i + 4]]),
            ),
        ],
      );
    }
    if (_kind == 2) {
      Widget child = SizedBox.square(
        dimension: 16,
        child: ColoredBox(color: _colors[_data[4]]),
      );
      for (int i = _depth - 1; i >= 0; i--) {
        final padded = Padding(
          padding: const EdgeInsets.only(left: 1, top: 1),
          child: child,
        );
        child = i.isEven
            ? Row(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [padded],
              )
            : Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [padded],
              );
      }
      return Align(alignment: Alignment.topLeft, child: child);
    }
    return CustomPaint(painter: _BatchPainter(_kind, _data));
  }
}

class _BatchPainter extends CustomPainter {
  _BatchPainter(this.kind, this.data);

  final int kind;
  final Int32List data;

  @override
  void paint(ui.Canvas canvas, ui.Size size) {
    final pen = ui.Paint();
    if (kind == 1) {
      final path = ui.Path();
      for (int i = 0; i < data.length; i += 5) {
        path.moveTo(data[i].toDouble(), data[i + 1].toDouble());
        path.lineTo(data[i + 2].toDouble(), data[i + 3].toDouble());
      }
      pen
        ..style = ui.PaintingStyle.stroke
        ..strokeWidth = 2
        ..color = _colors[0];
      canvas.drawPath(path, pen);
      return;
    }
    for (int i = 0; i < data.length; i += 5) {
      pen.color = _colors[data[i + 4]];
      canvas.drawRect(
        ui.Rect.fromLTWH(
          data[i].toDouble(),
          data[i + 1].toDouble(),
          data[i + 2].toDouble(),
          data[i + 3].toDouble(),
        ),
        pen,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _BatchPainter oldDelegate) => true;
}
