import React, { useState } from 'react';
import { spotifyPlayer } from '../utils/spotify';

/** « The Sound of Malagasy Pop », tenue par Spotify : Ambondrona, Rossy, Jazz Mmc… */
const DEFAULT_PLAYLIST = 'https://open.spotify.com/playlist/7GEdG8oe7aQZkDqTahfYUd';
const LS_KEY = 'taxibe:radio';

/** Stockage bloqué (navigation privée, page intégrée) : comme s'il était vide, le jeu démarre quand même */
function savedPlaylist(): string {
    try {
        return localStorage.getItem(LS_KEY) ?? '';
    } catch {
        return '';
    }
}

export const TaxibeRadio: React.FC = () => {
    const [player, setPlayer] = useState(() => spotifyPlayer(savedPlaylist()) ?? spotifyPlayer(DEFAULT_PLAYLIST)!);
    const [link, setLink] = useState('');
    const [isWrongLink, setIsWrongLink] = useState(false);
    const [isMinimized, setIsMinimized] = useState(true);
    // Le lecteur se charge à la première ouverture, puis reste en place : replier la radio ne coupe pas la musique
    const [isLoaded, setIsLoaded] = useState(false);

    // Le lecteur garde le clavier après un clic : on le rend au jeu
    const restoreGameFocus = () => {
        if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }
        window.focus();
    };

    const changePlaylist = (e: React.FormEvent) => {
        e.preventDefault();
        const next = spotifyPlayer(link);
        setIsWrongLink(!next);
        if (!next) return;
        setPlayer(next);
        setLink('');
        try {
            localStorage.setItem(LS_KEY, link);
        } catch {
            /* la playlist reste celle de cette partie */
        }
        restoreGameFocus();
    };

    return (
        <div
            onMouseLeave={restoreGameFocus}
            className="rounded-xl border border-amber-500/40 bg-zinc-950/90 text-zinc-100 shadow-2xl backdrop-blur-md"
        >
            <button
                type="button"
                aria-expanded={!isMinimized}
                onClick={() => {
                    setIsMinimized((v) => !v);
                    setIsLoaded(true);
                    restoreGameFocus();
                }}
                className="flex w-full items-center justify-between px-3 py-2"
            >
                <span className="font-mono text-xs font-bold text-amber-400">AUTORADIO SPOTIFY</span>
                <span className="rounded bg-zinc-800 px-2 py-0.5 text-[11px]">{isMinimized ? '▲' : '▼'}</span>
            </button>

            {isLoaded && (
                <div className={isMinimized ? 'hidden' : 'space-y-2 border-t border-zinc-800 p-3'}>
                    <iframe
                        title="Lecteur Spotify"
                        src={player}
                        height={152}
                        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                        className="w-full rounded-xl border-0"
                    />
                    <form onSubmit={changePlaylist} className="flex gap-1.5">
                        <input
                            type="text"
                            value={link}
                            onChange={(e) => setLink(e.target.value)}
                            aria-label="Lien d’une playlist Spotify"
                            placeholder="Colle le lien de ta playlist…"
                            className="min-w-0 flex-1 rounded bg-zinc-900 px-2.5 py-1.5 text-xs text-white outline-none ring-1 ring-zinc-700 focus:ring-emerald-500"
                        />
                        <button
                            type="submit"
                            className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-500"
                        >
                            Mettre
                        </button>
                    </form>
                    {isWrongLink && (
                        <p role="alert" className="rounded bg-red-950/80 p-2 text-[11px] text-red-300">
                            Ce n’est pas un lien Spotify. Dans Spotify : Partager, puis Copier le lien de la playlist.
                        </p>
                    )}
                    <p className="text-[11px] leading-snug text-zinc-400">
                        « Preview » : extraits seulement. Connecte-toi sur{' '}
                        <a href="https://open.spotify.com" target="_blank" rel="noreferrer" className="text-emerald-400 underline">
                            open.spotify.com
                        </a>{' '}
                        dans ce navigateur pour les titres entiers.
                    </p>
                </div>
            )}
        </div>
    );
};
