'use strict';
'require view';

// the entry of the app at /hako/: it shares the session of LuCI, which it
// reads from the storage of this origin, and comes back here to log in
return view.extend({
  render() {
    try {
      localStorage.setItem('hako.session', L.env.sessionid);
    } catch (e) {
      return E('p', {}, 'Allow access to browser storage to open Hako.');
    }
    location.replace('/hako/');
    return E('p', {}, 'Opening Hako…');
  },

  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
