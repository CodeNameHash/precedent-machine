'use strict';

const loaders = {
  d11: () => require('./d11.json'),
  d42: () => require('./d42.json'),
  d52: () => require('./d52.json'),
  d87: () => require('./d87.json'),
  d130: () => require('./d130.json'),
  d1025: () => require('./d1025.json'),
  d1045: () => require('./d1045.json'),
};

module.exports = id => loaders[id]();
