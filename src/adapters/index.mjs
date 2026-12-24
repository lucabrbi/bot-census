// To add a source: describe it in registry.mjs, write an adapter that takes ctx, and list it here.
import { goaccess, honeypot, mysite, radar, ranges, robots } from './crawlers.mjs';
import { github, prs } from './developer.mjs';
import { certs, npm, scans } from './infrastructure.mjs';
import { osm, pageviews, wiki } from './knowledge.mjs';
import { bluesky, hn, lemmy, mastodon } from './social.mjs';
export const ADAPTERS = { bluesky, mastodon, lemmy, hn, wiki, osm, github, prs, npm, certs, pageviews, scans, ranges, honeypot, robots, goaccess, mysite, radar };
