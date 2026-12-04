import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, LocateFixed, MapPin, X } from 'lucide-react';

interface GpsTrackerProps {
  fallbackCoordinates: string;
}

interface GpsPosition {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export function GpsTracker({ fallbackCoordinates }: GpsTrackerProps) {
  const [position, setPosition] = useState<GpsPosition | null>(null);
  const [watchId, setWatchId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => () => {
    if (watchId !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchId);
    }
  }, [watchId]);

  const coordinates = position
    ? `${position.latitude.toFixed(6)},${position.longitude.toFixed(6)}`
    : fallbackCoordinates;
  const googleMapsUrl = useMemo(
    () => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates)}`,
    [coordinates]
  );
  const mapsApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  const embeddedMapUrl = mapsApiKey
    ? `https://www.google.com/maps/embed/v1/view?key=${encodeURIComponent(mapsApiKey)}&center=${encodeURIComponent(coordinates)}&zoom=17`
    : '';

  const toggleTracking = () => {
    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
      setWatchId(null);
      setError('');
      return;
    }
    if (!navigator.geolocation) {
      setError('La géolocalisation n’est pas disponible sur cet appareil.');
      return;
    }
    setError('Autorisez la localisation dans votre navigateur.');
    let id = -1;
    id = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setPosition({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy
        });
        setError('');
      },
      (geoError) => {
        const messages: Record<number, string> = {
          1: 'Autorisation GPS refusée. Vérifiez les réglages du navigateur.',
          2: 'Position GPS indisponible. Réessayez dans un endroit dégagé.',
          3: 'La recherche GPS a expiré. Réessayez.'
        };
        setError(messages[geoError.code] ?? 'Impossible de lire la position GPS.');
        if (id !== -1) navigator.geolocation.clearWatch(id);
        setWatchId(null);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
    setWatchId(id);
  };

  return (
    <div className="fixed left-4 top-[122px] z-30 pointer-events-auto">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        className="flex items-center gap-2 rounded-xl hud-glass px-3 py-2 text-xs font-semibold text-white hover:bg-white/15"
        aria-expanded={isOpen}
      >
        <LocateFixed className={`h-4 w-4 ${watchId !== null ? 'text-[#34A853]' : 'text-[#F4A236]'}`} />
        {watchId !== null ? 'GPS réel actif' : 'GPS réel'}
      </button>

      {isOpen && (
        <section className="mt-2 w-[min(360px,calc(100vw-32px))] overflow-hidden rounded-2xl hud-glass text-white shadow-2xl">
          <header className="flex items-center justify-between border-b border-white/10 px-3 py-2">
            <span className="flex items-center gap-2 text-xs font-bold"><MapPin className="h-4 w-4 text-[#34A853]" />Suivi GPS en direct</span>
            <button type="button" onClick={() => setIsOpen(false)} aria-label="Fermer" className="rounded p-1 hover:bg-white/10"><X className="h-4 w-4" /></button>
          </header>

          {embeddedMapUrl ? (
            <iframe title="Carte Google Maps et position GPS" src={embeddedMapUrl} className="h-48 w-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
          ) : (
            <div className="flex h-32 flex-col items-center justify-center gap-2 bg-black/25 px-4 text-center">
              <MapPin className="h-6 w-6 text-[#34A853]" />
              <p className="text-xs text-white/80">La carte Google s’ouvrira à la position suivie.</p>
            </div>
          )}

          <div className="space-y-2 p-3">
            <div className="font-mono-num text-[11px] text-[#D6C7B8]">
              {position ? `${coordinates} · précision ±${Math.round(position.accuracy)} m` : `Position de départ : ${coordinates}`}
            </div>
            {error && <p role="status" className="text-[11px] text-amber-200">{error}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={toggleTracking} className={`flex-1 rounded-lg px-3 py-2 text-xs font-bold ${watchId !== null ? 'bg-red-600/80 hover:bg-red-500' : 'bg-[#2E8B57] hover:bg-[#34A853]'}`}>
                {watchId !== null ? 'Arrêter le suivi' : 'Démarrer le suivi'}
              </button>
              <a href={googleMapsUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20">
                Google Maps <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            {!mapsApiKey && <p className="text-[10px] text-white/50">Pour afficher la carte dans le jeu, configurez VITE_GOOGLE_MAPS_API_KEY.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
