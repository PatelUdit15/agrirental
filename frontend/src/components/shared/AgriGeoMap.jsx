import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2, Minimize2, Undo2, Trash2, MapPin, Pentagon } from 'lucide-react';

const SQ_METRES_PER_ACRE = 4046.8564224;
const EARTH_RADIUS_M = 6371008.8;

/** Client-side spherical polygon area preview (backend recalculates authoritatively). */
function computePreviewArea(latLngs) {
  if (!Array.isArray(latLngs) || latLngs.length < 3) {
    return { sqMetres: 0, acres: 0, hectares: 0, perimeterM: 0 };
  }
  const toRad = (d) => (d * Math.PI) / 180;
  let total = 0;
  let perimeter = 0;
  for (let i = 0; i < latLngs.length; i++) {
    const p1 = latLngs[i];
    const p2 = latLngs[(i + 1) % latLngs.length];
    total += (toRad(p2[1]) - toRad(p1[1])) * (2 + Math.sin(toRad(p1[0])) + Math.sin(toRad(p2[0])));
    const dLat = toRad(p2[0] - p1[0]);
    const dLon = toRad(p2[1] - p1[1]);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(p1[0])) * Math.cos(toRad(p2[0])) * Math.sin(dLon / 2) ** 2;
    perimeter += EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  const sqMetres = Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
  return {
    sqMetres: Math.round(sqMetres),
    acres: sqMetres / SQ_METRES_PER_ACRE,
    hectares: sqMetres / 10000,
    perimeterM: Math.round(perimeter),
  };
}

/**
 * Reusable production-oriented agricultural map powered by Leaflet + OpenStreetMap.
 * Supports real street tiles, markers, route polylines, interactive polygon drawing,
 * equipment-access entrance marking, fullscreen toggle, and live spherical area preview.
 */
export default function AgriGeoMap({
  center = [22.7196, 75.8577], // Indore default
  zoom = 12,
  markers = [], // [{ lat, lng, label, kind: 'field'|'village'|'depot'|'equipment', popup }]
  polygon = null, // GeoJSON Polygon { type: 'Polygon', coordinates: [[[lng,lat],...]] }
  routeCoords = null, // [[lat,lng], ...]
  editable = false,
  onPolygonChange = null, // (geoJsonPolygon | null, metrics) => void
  onEntranceSelect = null, // ({ latitude, longitude }) => void
  entrance = null, // { latitude, longitude }
  height = 360,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);
  const [drawMode, setDrawMode] = useState('none'); // 'none' | 'polygon' | 'entrance'
  const [draftPoints, setDraftPoints] = useState([]); // [[lat,lng],...]
  const [fullscreen, setFullscreen] = useState(false);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { center, zoom, zoomControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Handle interactive clicks for polygon drawing or entrance marking
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onClick = (e) => {
      const { lat, lng } = e.latlng;
      if (drawMode === 'polygon') {
        setDraftPoints((prev) => {
          const next = [...prev, [lat, lng]];
          if (onPolygonChange && next.length >= 3) {
            const ring = [...next.map(([la, ln]) => [ln, la]), [next[0][1], next[0][0]]];
            onPolygonChange({ type: 'Polygon', coordinates: [ring] }, computePreviewArea(next));
          }
          return next;
        });
      } else if (drawMode === 'entrance' && onEntranceSelect) {
        onEntranceSelect({ latitude: Number(lat.toFixed(7)), longitude: Number(lng.toFixed(7)) });
        setDrawMode('none');
      }
    };
    map.on('click', onClick);
    return () => map.off('click', onClick);
  }, [drawMode, onPolygonChange, onEntranceSelect]);

  // Render markers, saved polygon, draft polygon, entrance, and route polyline
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const bounds = [];

    const colorByKind = { field: '#166534', village: '#2563eb', depot: '#d97706', equipment: '#7c3aed' };
    for (const m of markers) {
      if (m.lat == null || m.lng == null) continue;
      const circle = L.circleMarker([m.lat, m.lng], {
        radius: m.kind === 'depot' ? 8 : 6,
        color: colorByKind[m.kind] || '#166534',
        fillColor: colorByKind[m.kind] || '#166534',
        fillOpacity: 0.85,
        weight: 2,
      });
      circle.bindPopup(`<strong>${m.label || 'Location'}</strong>${m.popup ? `<br/>${m.popup}` : ''}`);
      circle.addTo(group);
      bounds.push([m.lat, m.lng]);
    }

    if (entrance?.latitude != null && entrance?.longitude != null) {
      L.circleMarker([entrance.latitude, entrance.longitude], {
        radius: 7,
        color: '#ea580c',
        fillColor: '#fb923c',
        fillOpacity: 0.9,
        weight: 2,
      })
        .bindPopup('<strong>Field Access Entrance</strong>')
        .addTo(group);
      bounds.push([entrance.latitude, entrance.longitude]);
    }

    const activeRing =
      draftPoints.length >= 2
        ? draftPoints
        : polygon?.coordinates?.[0]?.map(([lng, lat]) => [lat, lng]) || null;

    if (activeRing && activeRing.length >= 2) {
      const poly =
        activeRing.length >= 3
          ? L.polygon(activeRing, { color: '#15803d', fillColor: '#22c55e', fillOpacity: 0.25, weight: 2.5 })
          : L.polyline(activeRing, { color: '#15803d', dashArray: '4 4', weight: 2 });
      poly.addTo(group);
      for (const pt of activeRing) bounds.push(pt);
    }

    if (Array.isArray(routeCoords) && routeCoords.length >= 2) {
      L.polyline(routeCoords, { color: '#2563eb', weight: 3.5, opacity: 0.85 }).addTo(group);
      for (const pt of routeCoords) bounds.push(pt);
    }

    if (bounds.length >= 2 && drawMode === 'none') {
      map.fitBounds(bounds, { padding: [24, 24], maxZoom: 16 });
    } else if (bounds.length === 1 && drawMode === 'none') {
      map.setView(bounds[0], Math.max(zoom, 13));
    }
  }, [markers, polygon, draftPoints, routeCoords, entrance, drawMode]);

  const metrics = computePreviewArea(draftPoints);

  const undoPoint = () => {
    setDraftPoints((prev) => {
      const next = prev.slice(0, -1);
      if (onPolygonChange) {
        if (next.length >= 3) {
          const ring = [...next.map(([la, ln]) => [ln, la]), [next[0][1], next[0][0]]];
          onPolygonChange({ type: 'Polygon', coordinates: [ring] }, computePreviewArea(next));
        } else {
          onPolygonChange(null, { sqMetres: 0, acres: 0, hectares: 0, perimeterM: 0 });
        }
      }
      return next;
    });
  };

  const clearDraft = () => {
    setDraftPoints([]);
    setDrawMode('none');
    if (onPolygonChange) onPolygonChange(null, { sqMetres: 0, acres: 0, hectares: 0, perimeterM: 0 });
  };

  return (
    <div className={fullscreen ? 'fixed inset-0 z-50 flex flex-col bg-white p-3' : 'rounded-card border border-border bg-white'}>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded bg-secondary/50 px-2 py-0.5 font-medium text-primary">OSM Street Map</span>
          <span className="text-[11px] text-muted" title="No free-tier unauthenticated satellite tile provider configured">
            (No licensed free satellite layer)
          </span>
          {editable && (
            <>
              <button
                type="button"
                onClick={() => setDrawMode(drawMode === 'polygon' ? 'none' : 'polygon')}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 ${
                  drawMode === 'polygon' ? 'border-primary bg-primary text-white' : 'border-border bg-white text-ink'
                }`}
              >
                <Pentagon className="h-3.5 w-3.5" /> {drawMode === 'polygon' ? 'Drawing… (Click map)' : 'Draw Boundary'}
              </button>
              <button
                type="button"
                onClick={() => setDrawMode(drawMode === 'entrance' ? 'none' : 'entrance')}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 ${
                  drawMode === 'entrance' ? 'border-warning bg-warning text-white' : 'border-border bg-white text-ink'
                }`}
              >
                <MapPin className="h-3.5 w-3.5" /> Set Entrance
              </button>
              {draftPoints.length > 0 && (
                <>
                  <button type="button" onClick={undoPoint} className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-surface">
                    <Undo2 className="h-3.5 w-3.5" /> Undo
                  </button>
                  <button type="button" onClick={clearDraft} className="inline-flex items-center gap-1 rounded border border-danger/30 px-2 py-1 text-danger hover:bg-[#fee2e2]/30">
                    <Trash2 className="h-3.5 w-3.5" /> Clear
                  </button>
                </>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setFullscreen((f) => !f);
            setTimeout(() => mapRef.current?.invalidateSize(), 150);
          }}
          className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-surface"
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          {fullscreen ? 'Exit' : 'Fullscreen'}
        </button>
      </div>

      {/* Map canvas */}
      <div
        ref={containerRef}
        style={{ height: fullscreen ? '100%' : `${height}px`, width: '100%' }}
        className="z-0 min-h-[260px]"
      />

      {/* Live estimate footer */}
      {editable && draftPoints.length >= 3 && (
        <div className="flex flex-wrap items-center gap-4 border-t border-border bg-[#f0fdf4]/60 px-3 py-2 text-[12px] text-ink">
          <span><strong>Est. Area:</strong> {metrics.acres.toFixed(2)} acres</span>
          <span>{metrics.hectares.toFixed(3)} ha</span>
          <span>{metrics.sqMetres.toLocaleString('en-IN')} m²</span>
          <span>Perimeter: {metrics.perimeterM.toLocaleString('en-IN')} m</span>
          <span className="text-[11px] text-muted">Estimate only (authoritative area recalculated on backend)</span>
        </div>
      )}
    </div>
  );
}
