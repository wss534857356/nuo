// Each sample is a real 1x1 SceneView rectangle. This deterministic color
// function is also used by the probe to validate the resulting canvas.
function pixel(i, night, reply) {
  const x = i % 50, y = Math.floor(i / 50)
  const noise = (x * 47 + y * 13 + x * y * 17) % 37
  // One late update lights the cabin window after the day/night change.
  if (x === 34 && y === 14) return reply ? '#ffdb68' : '#432f49'
  if (y === 12 && x === 34 || y === 13 && x >= 33 && x <= 35) return night ? '#1c2848' : '#8c4d45'
  if (y === 14 && (x === 33 || x === 35)) return night ? '#60556d' : '#e2a56f'
  const front = 17 + 2.4 * Math.sin(x / 7 - 2) - 3 * Math.cos(x / 10)
  if (y >= front) return night ? '#12273d' : '#124a53'
  if (y >= 15 + 2 * Math.sin(x / 8 - .5)) return night ? '#174961' : '#257876'
  if (y >= 11 + Math.abs((x+6)%15-7)*.54 + Math.sin(x*.3)) return night ? '#31758c' : '#50a096'
  if (y >= 7 + Math.abs((x+12)%23-11)*.54 + Math.sin(x*.44)) return night ? '#48638b' : '#92c4b4'
  if ((x-36)**2 + (y-5)**2 <= 10) return night ? '#ffefbf' : '#ffad53'
  if (night && noise === 2) return '#b2ebdf'
  if (!night && ((y===4 && x>=6 && x<=13) || (y===3 && x>=9 && x<=11) ||
      (y===7 && x>=17 && x<=24) || (y===6 && x>=19 && x<=21))) return '#fff9e9'
  return night ? (y<4?'#202f60':y<8?'#344674':'#656387') :
    (y<4?'#a2d8dd':y<8?'#c8e4dd':'#ffe0ad')
}
