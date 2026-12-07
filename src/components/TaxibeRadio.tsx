import React, { useEffect, useRef, useState } from 'react';

// Colle ton Client ID Spotify ici (ou saisis-le directement dans l'autoradio en jeu)
const DEFAULT_CLIENT_ID = '';
const SCOPES = [
    'streaming',
    'user-read-email',
    'user-read-private',
    'user-read-playback-state',
    'user-modify-playback-state',
    'playlist-read-private',
    'playlist-read-collaborative'
].join(' ');

interface SpotifyPlaylist {
    id: string;
    name: string;
    uri: string;
}

interface TrackInfo {
    title: string;
    artist: string;
    cover: string;
    isPlaying: boolean;
}

declare global {
    interface Window {
        onSpotifyWebPlaybackSDKReady?: () => void;
        Spotify?: {
            Player: new (options: {
                name: string;
                getOAuthToken: (cb: (token: string) => void) => void;
                volume?: number;
            }) => any;
        };
    }
}

function generateRandomString(length: number): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const values = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(values, (v) => chars[v % chars.length]).join('');
}

async function sha256Base64Url(plain: string): Promise<string> {
    const data = new TextEncoder().encode(plain);
    const hash = await crypto.subtle.digest('SHA-256', data);
    return btoa(String.fromCharCode(...new Uint8Array(hash)))
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}

/** Stockage bloqué (navigation privée, page intégrée) : comme s'il était vide, le jeu démarre quand même */
function stored(store: 'localStorage' | 'sessionStorage', key: string): string | null {
    try {
        return window[store].getItem(key);
    } catch {
        return null;
    }
}

export const TaxibeRadio: React.FC = () => {
    const [clientId, setClientId] = useState<string>(
        () => stored('localStorage', 'spotify_client_id') || DEFAULT_CLIENT_ID
    );
    const [token, setToken] = useState<string | null>(() => stored('sessionStorage', 'spotify_access_token'));
    const [deviceId, setDeviceId] = useState<string | null>(null);
    const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
    const [selectedPlaylistUri, setSelectedPlaylistUri] = useState<string>('');
    const [track, setTrack] = useState<TrackInfo | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    // Repliée, sauf au retour de la connexion Spotify (résultat ou erreur à lire)
    const [isMinimized, setIsMinimized] = useState(() => !/[?&](code|error)=/.test(window.location.search));

    const playerRef = useRef<any>(null);
    const redirectUri = 'http://127.0.0.1:5173/';
    const isExpectedOrigin =
        typeof window !== 'undefined' && `${window.location.origin}/` === redirectUri;

    // 1. Gestion du retour OAuth (?code=... ou ?error=...) après connexion Spotify
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const oauthError = params.get('error');
        const code = params.get('code');

        if (oauthError) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setErrorMsg(`Autorisation Spotify refusée (${oauthError}).`);
            return;
        }

        if (!code) return;

        window.history.replaceState({}, document.title, window.location.pathname);

        const verifier = sessionStorage.getItem('spotify_pkce_verifier');
        const savedClientId = localStorage.getItem('spotify_client_id') || DEFAULT_CLIENT_ID;

        if (!verifier || !savedClientId) {
            setErrorMsg(
                'Session PKCE introuvable (origine différente). Ouvre le jeu sur http://127.0.0.1:5173/ puis reconnecte-toi.'
            );
            return;
        }

        fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: savedClientId,
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: verifier
            })
        })
            .then((res) => res.json())
            .then((data) => {
                sessionStorage.removeItem('spotify_pkce_verifier');
                if (data.access_token) {
                    sessionStorage.setItem('spotify_access_token', data.access_token);
                    setToken(data.access_token);
                    setErrorMsg(null);
                } else {
                    const detail = data.error_description || data.error || 'Vérifie ton Redirect URI.';
                    setErrorMsg(`Échec de connexion Spotify (${detail}).`);
                }
            })
            .catch(() => setErrorMsg('Erreur réseau lors de la connexion Spotify.'));
    }, [redirectUri]);

    // 2. Initialisation du Spotify Web Playback SDK + chargement des playlists de l'utilisateur
    useEffect(() => {
        if (!token) return;

        // Charger les playlists de ton compte
        fetch('https://api.spotify.com/v1/me/playlists?limit=25', {
            headers: { Authorization: `Bearer ${token}` }
        })
            .then((res) => {
                if (res.status === 401) {
                    sessionStorage.removeItem('spotify_access_token');
                    setToken(null);
                    throw new Error('Session expirée');
                }
                return res.json();
            })
            .then((data) => {
                if (Array.isArray(data?.items)) {
                    const list: SpotifyPlaylist[] = data.items
                        .filter((p: any) => p && p.uri)
                        .map((p: any) => ({ id: p.id, name: p.name, uri: p.uri }));
                    setPlaylists(list);
                    if (list.length > 0) setSelectedPlaylistUri(list[0].uri);
                }
            })
            .catch(() => { });

        // Charger le script SDK Spotify
        const initPlayer = () => {
            if (!window.Spotify) return;
            const player = new window.Spotify.Player({
                name: 'Autoradio Taxi-Brousse 3D',
                getOAuthToken: (cb: (t: string) => void) => cb(token),
                volume: 0.75
            });

            player.addListener('ready', ({ device_id }: { device_id: string }) => {
                setDeviceId(device_id);
                setErrorMsg(null);
            });

            player.addListener('account_error', () => {
                setErrorMsg('Spotify Premium est requis pour lire les titres complets dans le jeu.');
            });

            player.addListener('player_state_changed', (state: any) => {
                if (!state || !state.track_window?.current_track) return;
                const current = state.track_window.current_track;
                setTrack({
                    title: current.name,
                    artist: current.artists.map((a: any) => a.name).join(', '),
                    cover: current.album?.images?.[0]?.url || '',
                    isPlaying: !state.paused
                });
            });

            player.connect();
            playerRef.current = player;
        };

        if (window.Spotify) {
            initPlayer();
        } else {
            window.onSpotifyWebPlaybackSDKReady = initPlayer;
            const existingScript = document.querySelector(
                'script[src="https://sdk.scdn.co/spotify-player.js"]'
            );
            if (!existingScript) {
                const script = document.createElement('script');
                script.src = 'https://sdk.scdn.co/spotify-player.js';
                script.async = true;
                document.body.appendChild(script);
            }
        }

        return () => {
            if (playerRef.current) {
                playerRef.current.disconnect();
                playerRef.current = null;
            }
        };
    }, [token]);

    // Lancer la connexion OAuth Spotify
    const handleConnectSpotify = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isExpectedOrigin) {
            setErrorMsg(
                `Ouvre d'abord le jeu sur ${redirectUri} (sinon la session OAuth est perdue au retour de Spotify).`
            );
            return;
        }

        const trimmedId = clientId.trim();
        if (!trimmedId) {
            setErrorMsg('Colle d’abord ton Client ID Spotify.');
            return;
        }

        localStorage.setItem('spotify_client_id', trimmedId);
        const verifier = generateRandomString(64);
        const challenge = await sha256Base64Url(verifier);
        sessionStorage.setItem('spotify_pkce_verifier', verifier);

        const authUrl = new URL('https://accounts.spotify.com/authorize');
        authUrl.searchParams.set('client_id', trimmedId);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('scope', SCOPES);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('code_challenge', challenge);

        window.location.href = authUrl.toString();
    };

    // Lancer la lecture d'une de tes playlists sur l'autoradio
    const playPlaylist = async (playlistUri: string) => {
        if (!token || !deviceId || !playlistUri) return;
        setSelectedPlaylistUri(playlistUri);
        await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${deviceId}`, {
            method: 'PUT',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ context_uri: playlistUri })
        });
    };

    const restoreGameFocus = () => {
        if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }
        window.focus();
    };

    return (
        <div
            onMouseLeave={restoreGameFocus}
            className="rounded-xl border border-amber-500/40 bg-zinc-950/90 text-zinc-100 shadow-2xl backdrop-blur-md"
        >
            {/* En-tête autoradio */}
            <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2">
                <div className="flex items-center gap-2">
                    <span
                        className={`inline-block h-2 w-2 rounded-full ${deviceId ? 'animate-pulse bg-emerald-400' : 'bg-amber-400'
                            }`}
                    />
                    <span className="font-mono text-xs font-bold text-amber-400">
                        {deviceId ? 'SPOTIFY LIVE' : 'AUTORADIO FM'}
                    </span>
                </div>

                <div className="flex items-center gap-1">
                    {token && (
                        <button
                            type="button"
                            onClick={() => {
                                sessionStorage.removeItem('spotify_access_token');
                                setToken(null);
                                setDeviceId(null);
                            }}
                            className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-400 hover:text-white"
                        >
                            Déco
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setIsMinimized((v) => !v)}
                        className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] hover:bg-zinc-700"
                    >
                        {isMinimized ? '▲' : '▼'}
                    </button>
                </div>
            </div>

            {!isMinimized && (
                <div className="p-3">
                    {errorMsg && (
                        <p className="mb-2 rounded bg-red-950/80 p-2 text-[11px] text-red-300">
                            {errorMsg}
                        </p>
                    )}

                    {!token ? (
                        <form onSubmit={handleConnectSpotify} className="space-y-2">
                            {!isExpectedOrigin && (
                                <div className="rounded border border-amber-500/40 bg-amber-950/60 p-2 text-[11px] text-amber-200">
                                    Tu es sur <code className="font-mono">{window.location.origin}/</code>. Pour
                                    connecter Spotify, ouvre le jeu sur{' '}
                                    <code className="font-mono">{redirectUri}</code>.
                                    <button
                                        type="button"
                                        onClick={() => {
                                            window.location.href = redirectUri;
                                        }}
                                        className="mt-1.5 block w-full rounded bg-amber-600 py-1 text-center font-bold text-zinc-950 hover:bg-amber-500"
                                    >
                                        Basculer vers {redirectUri}
                                    </button>
                                </div>
                            )}
                            <p className="text-[11px] text-zinc-400">
                                Connecte ton compte Spotify pour jouer tes playlists en entier (Redirect URI :{' '}
                                <code className="text-amber-300">{redirectUri}</code>)
                            </p>
                            <input
                                type="text"
                                value={clientId}
                                onChange={(e) => setClientId(e.target.value)}
                                placeholder="Colle ton Spotify Client ID..."
                                className="w-full rounded bg-zinc-900 px-2.5 py-1.5 text-xs text-white outline-none ring-1 ring-zinc-700 focus:ring-emerald-500"
                            />
                            <button
                                type="submit"
                                className="w-full rounded-lg bg-emerald-600 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                            >
                                Connecter mon compte Spotify
                            </button>
                        </form>
                    ) : (
                        <div className="space-y-2.5">
                            {/* Sélecteur de tes playlists Spotify */}
                            <div className="flex gap-1.5">
                                <select
                                    value={selectedPlaylistUri}
                                    onChange={(e) => playPlaylist(e.target.value)}
                                    className="flex-1 truncate rounded bg-zinc-900 px-2 py-1.5 text-xs text-zinc-100 ring-1 ring-zinc-700"
                                >
                                    {playlists.map((pl) => (
                                        <option key={pl.id} value={pl.uri}>
                                            {pl.name}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    disabled={!deviceId || !selectedPlaylistUri}
                                    onClick={() => playPlaylist(selectedPlaylistUri)}
                                    className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white disabled:opacity-40"
                                >
                                    Lancer
                                </button>
                            </div>

                            {/* Morceau en cours & contrôles */}
                            {track ? (
                                <div className="flex items-center gap-2.5 rounded-lg bg-zinc-900/90 p-2">
                                    {track.cover && (
                                        <img
                                            src={track.cover}
                                            alt={track.title}
                                            className="h-11 w-11 rounded object-cover"
                                        />
                                    )}
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-xs font-bold text-white">{track.title}</div>
                                        <div className="truncate text-[11px] text-zinc-400">{track.artist}</div>
                                    </div>
                                </div>
                            ) : (
                                <div className="rounded-lg bg-zinc-900/60 p-2 text-center text-[11px] text-zinc-400">
                                    {deviceId
                                        ? 'Choisis une playlist et clique sur Lancer'
                                        : 'Connexion au lecteur Spotify...'}
                                </div>
                            )}

                            <div className="flex items-center justify-center gap-3">
                                <button
                                    type="button"
                                    onClick={() => playerRef.current?.previousTrack()}
                                    className="rounded bg-zinc-800 px-3 py-1 text-xs hover:bg-zinc-700"
                                >
                                    ⏮
                                </button>
                                <button
                                    type="button"
                                    onClick={() => playerRef.current?.togglePlay()}
                                    className="rounded-full bg-emerald-500 px-4 py-1 text-xs font-bold text-zinc-950 hover:bg-emerald-400"
                                >
                                    {track?.isPlaying ? '⏸ Pause' : '▶ Play'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => playerRef.current?.nextTrack()}
                                    className="rounded bg-zinc-800 px-3 py-1 text-xs hover:bg-zinc-700"
                                >
                                    ⏭
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};