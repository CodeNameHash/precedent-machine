'use strict';

function explicitProductDatabase(env = process.env) {
  return { url: env.PRODUCT_SUPABASE_URL || null, key: env.PRODUCT_SUPABASE_SERVICE_ROLE_KEY || null };
}

module.exports = { explicitProductDatabase };
