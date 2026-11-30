'use strict';

const manifest = require('./story-readings/manifest.json');
const readings = {
  metsera: () => require('./story-readings/metsera.json'),
  '2seventy': () => require('./story-readings/2seventy.json'),
  'intra-cellular': () => require('./story-readings/intra-cellular.json'),
  ambrx: () => require('./story-readings/ambrx.json'),
  rayzebio: () => require('./story-readings/rayzebio.json'),
  karuna: () => require('./story-readings/karuna.json'),
  mirati: () => require('./story-readings/mirati.json'),
  momenta: () => require('./story-readings/momenta.json'),
};

function registration(links) {
  for (const link of Array.isArray(links) ? links : []) {
    if (typeof link?.url !== 'string' || !link.url.startsWith('/storylines/deals/')) continue;
    const url = new URL(link.url, 'https://research.invalid');
    const match = /^\/storylines\/deals\/([a-f0-9]{64})$/.exec(url.pathname);
    const pin = match && manifest[match[1]];
    if (pin && ['selection_kind','registration_key','reading_revision'].every(key =>
      url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === pin[key])) return pin;
  }
  return null;
}

function hasStoryForLinks(links) {
  return Boolean(registration(links));
}

function storyForLinks(links) {
  const pin = registration(links);
  return pin ? readings[pin.key]() : null;
}

module.exports = { registration, hasStoryForLinks, storyForLinks };
