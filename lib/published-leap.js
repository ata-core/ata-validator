'use strict';

// Called after dateTime. Normalize the preceding second to UTC before
// looking up the insertion date (IERS Bulletin C, through 2016-12-31).
// Date.parse cannot represent second 60. Strip any fractional part too.
function publishedLeap (s) {
  if (s[17] !== '6') return true;
  const zone = /[zZ]$/.test(s) ? 'Z' : s.slice(-6);
  const utc = new Date(s.slice(0, 10) + 'T' + s.slice(11, 17) + '59' + zone).toISOString();
  return '1972-06-30 1972-12-31 1973-12-31 1974-12-31 1975-12-31 1976-12-31 1977-12-31 1978-12-31 1979-12-31 1981-06-30 1982-06-30 1983-06-30 1985-06-30 1987-12-31 1989-12-31 1990-12-31 1992-06-30 1993-06-30 1994-06-30 1995-12-31 1997-06-30 1998-12-31 2005-12-31 2008-12-31 2012-06-30 2015-06-30 2016-12-31'.includes(utc.slice(0, 10));
}

module.exports = { publishedLeap };
