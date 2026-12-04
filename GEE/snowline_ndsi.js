// ============================================================================
// Aspect-Controlled Snowline Elevation & Glacier Extent (Chandra Basin, HP)
// Datasets: Sentinel-2 SR Harmonized (2017–2026) & Copernicus GLO-30 DEM
// ============================================================================

// 1. Define Study Area (Chandra Basin, Lahaul-Spiti, Himachal Pradesh)
var aoi = ee.Geometry.Rectangle([77.15, 32.15, 77.75, 32.55]);
Map.centerObject(aoi, 10);

// 2. Load Copernicus GLO-30 DEM & Compute Terrain Aspect
var dem = ee.ImageCollection('COPERNICUS/DEM/GLO30')
            .filterBounds(aoi)
            .select('DEM')
            .mosaic()
            .clip(aoi);

var aspect = ee.Terrain.aspect(dem);
// North-facing: 315–360 deg or 0–45 deg | South-facing: 135–225 deg
var northMask = aspect.gte(315).or(aspect.lte(45));
var southMask = aspect.gte(135).and(aspect.lte(225));

// 3. Cloud Masking Function for Sentinel-2 SR (using Scene Classification Layer)
function maskS2Clouds(image) {
  var scl = image.select('SCL');
  // Keep vegetated (4), bare soil (5), water (6), snow/ice (11)
  var clear = scl.eq(4).or(scl.eq(5)).or(scl.eq(6)).or(scl.eq(11));
  return image.updateMask(clear).divide(10000);
}

// 4. Compute Late-Summer (Aug 15 – Sep 30) NDSI Composite for a Given Year
function getSnowMask(year) {
  var start = ee.Date.fromYMD(year, 8, 15);
  var end   = ee.Date.fromYMD(year, 9, 30);

  var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
             .filterBounds(aoi)
             .filterDate(start, end)
             .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 30))
             .map(maskS2Clouds)
             .median()
             .clip(aoi);

  var ndsi = s2.normalizedDifference(['B3', 'B11']).rename('NDSI');
  // Standard snow/ice threshold: NDSI > 0.4, NIR (B8) > 0.11, Green (B3) > 0.10
  var snow = ndsi.gt(0.4).and(s2.select('B8').gt(0.11)).and(s2.select('B3').gt(0.10));
  return snow.rename('snow');
}

// 5. Visualize 2017 vs. 2026 Late-Summer Snow/Ice Extent
var snow2017 = getSnowMask(2017);
var snow2026 = getSnowMask(2026);

Map.addLayer(dem, {min: 3000, max: 6200, palette: ['2b2d42', '8d99ae', 'edf2f4']}, 'Copernicus DEM (m)', false);
Map.addLayer(snow2017.selfMask(), {palette: ['00b4d8']}, 'Snow/Ice Extent 2017');
Map.addLayer(snow2026.selfMask(), {palette: ['e63946']}, 'Snow/Ice Extent 2026');

// 6. Export Snow Area by 200 m Elevation Bins (North vs. South Aspect) to Google Drive
var elevBins = ee.List.sequence(3600, 5800, 200);

var stats = ee.FeatureCollection(elevBins.map(function(low) {
  low = ee.Number(low);
  var high = low.add(200);
  var bandMask = dem.gte(low).and(dem.lt(high));
  var pixelArea = ee.Image.pixelArea().divide(1e6); // km^2

  var northArea2026 = pixelArea.updateMask(snow2026.and(bandMask).and(northMask))
    .reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: 30, maxPixels: 1e9}).get('area');
  var southArea2026 = pixelArea.updateMask(snow2026.and(bandMask).and(southMask))
    .reduceRegion({reducer: ee.Reducer.sum(), geometry: aoi, scale: 30, maxPixels: 1e9}).get('area');

  return ee.Feature(null, {
    'elev_min_m': low,
    'elev_max_m': high,
    'north_snow_km2_2026': northArea2026,
    'south_snow_km2_2026': southArea2026
  });
}));

Export.table.toDrive({
  collection: stats,
  description: 'Chandra_Snowline_Aspect_2026',
  fileFormat: 'CSV'
});