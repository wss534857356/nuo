{{flutter_js}}
{{flutter_build_config}}

// Explicitly select the release target. Silently falling back to JS would
// invalidate a comparison with the separate Dart2JS + CanvasKit build.
const wantsWasm = _flutter.buildConfig.builds.some(b => b.renderer === 'skwasm');
_flutter.loader.load({
  config: {
    renderer: wantsWasm ? 'skwasm' : 'canvaskit',
    canvasKitBaseUrl: new URL('canvaskit/', document.baseURI).href,
    fontFallbackBaseUrl: new URL('assets/fonts/', document.baseURI).href,
    forceSingleThreadedSkwasm: true,
  },
});
