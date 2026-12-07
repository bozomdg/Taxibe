import assert from 'node:assert/strict';
import test from 'node:test';
import { spotifyPlayer } from './spotify.ts';

test('les liens copiés depuis Spotify ouvrent le lecteur, le reste est refusé', () => {
  const id = '7GEdG8oe7aQZkDqTahfYUd';
  const player = `https://open.spotify.com/embed/playlist/${id}?theme=0`;
  for (const link of [
    `https://open.spotify.com/playlist/${id}?si=abc123`,
    ` https://open.spotify.com/intl-fr/playlist/${id} `,
    `spotify:playlist:${id}`,
    player
  ]) assert.equal(spotifyPlayer(link), player);
  assert.equal(spotifyPlayer(`https://open.spotify.com/album/${id}`), `https://open.spotify.com/embed/album/${id}?theme=0`);
  for (const link of ['', 'salegy', 'https://open.spotify.com/', 'https://open.spotify.com/playlist/trop-court', `https://exemple.mg/playlist/${id}`]) {
    assert.equal(spotifyPlayer(link), null);
  }
});
