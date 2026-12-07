/** Lecteur Spotify à afficher pour un lien collé (playlist, album, artiste ou titre) ; null si ce n'en est pas un */
export function spotifyPlayer(link: string): string | null {
  const m = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?|spotify:)(playlist|album|artist|track)[/:]([A-Za-z0-9]{22})\b/.exec(link);
  return m && `https://open.spotify.com/embed/${m[1]}/${m[2]}?theme=0`;
}
