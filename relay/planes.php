<?php
// Chloe's aircraft relay (chloe4/relay/planes.php), for the Sky journey's "aircraft" switch.
// Upload to rnorth.com/chloe/planes.php. 2026-12-05 · Ronnie · written with Claude Code (Claude Opus 5.5)
//
// Why it exists: the free flight-tracking networks (adsb.fi, adsb.lol) don't let web pages
// read their data directly (no CORS header), so Chloe asks here and this asks them.
// What it sees: a 0.5° square (about 55 km), rounded again here whatever is sent, and the
// visitor's IP address as any web request does. It logs nothing itself and keeps only an
// 8-second cache file per square, so many listeners in one area make one request.
// What it returns: {now (ms), src, ac: [{hex, flight, t, r, lat, lon, alt (ft), gs (kt), track, age (s)}]},
// planes in the air within 40 nautical miles (74 km) of the square's centre.
// adsb.fi's open data is for non-commercial use, about 1 request a second; adsb.lol is the
// fallback (ODbL, open data).

header('Access-Control-Allow-Origin: *');
header('Content-Type: application/json');
header('Cache-Control: no-store');

$lat = isset($_GET['lat']) ? floatval($_GET['lat']) : 999;
$lon = isset($_GET['lon']) ? floatval($_GET['lon']) : 999;
if (abs($lat) > 90 || abs($lon) > 180) {
    http_response_code(400);
    echo '{"error":"lat and lon wanted"}';
    exit;
}
$lat = round($lat * 2) / 2;
$lon = round($lon * 2) / 2;

$cache = sys_get_temp_dir() . '/chloe-planes-' . md5($lat . ',' . $lon) . '.json';
if (is_file($cache) && time() - filemtime($cache) < 8) {
    readfile($cache);
    exit;
}

function fetch_url($url) {
    if (function_exists('curl_init')) {
        $c = curl_init($url);
        curl_setopt_array($c, array(
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 6,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_USERAGENT => 'chloe-planes-relay',
        ));
        $body = curl_exec($c);
        $code = curl_getinfo($c, CURLINFO_HTTP_CODE);
        curl_close($c);
        return ($body !== false && $code == 200) ? $body : false;
    }
    $ctx = stream_context_create(array('http' => array('timeout' => 6, 'header' => "User-Agent: chloe-planes-relay\r\n")));
    return @file_get_contents($url, false, $ctx);
}

$sources = array(
    sprintf('https://opendata.adsb.fi/api/v2/lat/%.1f/lon/%.1f/dist/40', $lat, $lon),
    sprintf('https://api.adsb.lol/v2/point/%.1f/%.1f/40', $lat, $lon),
);
foreach ($sources as $url) {
    $raw = fetch_url($url);
    if ($raw === false) continue;
    $j = json_decode($raw, true);
    if (!is_array($j)) continue;
    $list = isset($j['aircraft']) ? $j['aircraft'] : (isset($j['ac']) ? $j['ac'] : null);
    if (!is_array($list)) continue;
    $now = isset($j['now']) ? $j['now'] : time();
    if ($now < 1e11) $now = $now * 1000;          // adsb.fi gives seconds, adsb.lol milliseconds
    $out = array();
    foreach ($list as $a) {
        if (!isset($a['lat']) || !isset($a['lon'])) continue;
        $alt = isset($a['alt_geom']) ? $a['alt_geom'] : (isset($a['alt_baro']) ? $a['alt_baro'] : null);
        if (!is_numeric($alt)) continue;          // "ground", or no height
        $out[] = array(
            'hex' => isset($a['hex']) ? $a['hex'] : '',
            'flight' => isset($a['flight']) ? trim($a['flight']) : '',
            't' => isset($a['t']) ? $a['t'] : '',
            'r' => isset($a['r']) ? $a['r'] : '',          // registration (tail number), added 2026-12-05
            'lat' => $a['lat'], 'lon' => $a['lon'], 'alt' => $alt,
            'gs' => isset($a['gs']) ? $a['gs'] : 0,
            'track' => isset($a['track']) ? $a['track'] : 0,
            'age' => isset($a['seen_pos']) ? $a['seen_pos'] : 0,
        );
    }
    $body = json_encode(array('now' => round($now), 'src' => parse_url($url, PHP_URL_HOST), 'ac' => $out));
    @file_put_contents($cache, $body, LOCK_EX);
    echo $body;
    exit;
}
http_response_code(502);
echo '{"error":"no flight data just now"}';
