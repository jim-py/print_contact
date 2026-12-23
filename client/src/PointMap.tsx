import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Point } from "./DeliveryPicker";

export default function PointMap({points, selected, choose}: {
  points: Point[]; selected: string; choose: (point: Point) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const onChoose = useRef(choose);
  const [large, expand] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { onChoose.current = choose; }, [choose]);
  useEffect(() => {
    const element = host.current!;
    const instance = L.map(element, {scrollWheelZoom: false, minZoom: 3, maxZoom: 19});
    map.current = instance;
    const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19
    });
    tiles.on("tileerror", () => setFailed(true));
    tiles.on("tileload", () => setFailed(false));
    tiles.addTo(instance);
    const observer = new ResizeObserver(() => instance.invalidateSize());
    observer.observe(element);
    return () => { observer.disconnect(); instance.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const instance = map.current!;
    const group = L.layerGroup().addTo(instance);
    const bounds = L.latLngBounds([]);
    const pins = markers.current;
    for (const point of points) {
      if (point.lat == null || point.lon == null) continue;
      const coords = L.latLng(point.lat, point.lon);
      bounds.extend(coords);
      const label = document.createElement("span");
      label.textContent = point.address;
      const marker = L.marker(coords, {
        icon: L.divIcon({className: "pickup-pin", iconSize: [32, 38], iconAnchor: [16, 36]}),
        keyboard: false, riseOnHover: true
      }).bindTooltip(label, {direction: "top", offset: [0, -34]})
        .on("click", () => onChoose.current(point)).addTo(group);
      pins.set(point.id, marker);
    }
    if (bounds.isValid()) instance.fitBounds(bounds, {padding: [38, 42], maxZoom: 16, animate: false});
    return () => { group.remove(); pins.clear(); };
  }, [points]);

  useEffect(() => {
    const marker = markers.current.get(selected);
    if (!marker) return;
    marker.getElement()?.classList.add("is-selected");
    marker.setZIndexOffset(2000);
    map.current?.setView(marker.getLatLng(), Math.max(15, map.current.getZoom()), {animate: false});
    return () => {
      marker.getElement()?.classList.remove("is-selected");
      marker.setZIndexOffset(0);
    };
  }, [selected, points]);

  const hidden = !points.some(p => p.lat != null && p.lon != null);
  return <div hidden={hidden} className="map-frame">
    <div ref={host} className={"point-map" + (large ? " expanded" : "")} aria-label="Карта пунктов выдачи" />
    <button type="button" className="map-size" aria-expanded={large} onClick={() => expand(!large)}>
      {large ? "Свернуть" : "Развернуть"}
    </button>
    {failed && <small role="status">Карта загрузилась не полностью. Выберите пункт в списке.</small>}
  </div>;
}
