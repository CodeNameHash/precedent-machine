'use strict';

// Which application a deployment of this tree serves, decided in one place.
//
// true:  the owner-only biotech research release. Only `*.live.js` files under
//        pages/ are routes (next.config.js pageExtensions), and middleware.js
//        applies lib/research/site-routes.js, which redirects historical
//        bookmarks and withdraws unlisted APIs before session handling.
// false: the full mixed application, including processing, review, admin and
//        the Sale Process module under storylines/. Every `.js` page is a route.
//
// main deploys to production, so flipping this is a production route change.
const OWNER_RELEASE = true;

module.exports = { OWNER_RELEASE };
