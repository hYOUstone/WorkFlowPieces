import 'angular/angular.js';
import { createApi } from './api.js';
import './styles.css';

function AppController(api, $q, $window) {
  const vm = this;
  const pageSize = 20;
  const piecePath = (id) => `/pieces/${encodeURIComponent(id)}`;
  const mediaSlots = [
    { name: 'obraz', label: 'Obraz', mimes: ['image/jpeg', 'image/png', 'image/apng', 'image/gif', 'image/webp'] },
    { name: 'film', label: 'Film', mimes: ['video/mp4', 'video/webm'] }
  ];
  let appliedFilters;
  vm.mediaSlots = mediaSlots;

  vm.closePreview = () => {
    for (const file of vm.preview?.files ?? []) {
      if (file.url) $window.URL.revokeObjectURL(file.url);
    }
    vm.preview = null;
  };

  function clearWorkspace() {
    vm.closePreview();
    vm.view = 'pieces';
    vm.filters = { aktywny: '' };
    appliedFilters = {};
    vm.pieces = { data: [], page: 1, limit: pageSize, total: 0 };
    vm.pieceDraft = null;
    vm.history = null;
    vm.users = [];
    vm.userDraft = null;
  }

  function clearSession() {
    vm.profile = null;
    vm.credentials = { email: '', password: '' };
    clearWorkspace();
  }

  function run(action) {
    if (vm.busy) return;
    vm.busy = true;
    vm.error = vm.notice = '';
    return $q.resolve().then(action).catch((error) => {
      if (vm.profile && !api.hasSession()) clearSession();
      vm.error = error.message;
    }).finally(() => {
      vm.busy = false;
    });
  }

  function loadPieces(page = 1, filters = appliedFilters) {
    return api.request('GET', '/pieces', { params: { ...filters, page, limit: pageSize } }).then((result) => {
      const lastPage = Math.max(1, Math.ceil(result.total / result.limit));
      if (result.page > lastPage) return loadPieces(lastPage, filters);
      vm.closePreview();
      vm.pieces = result;
      appliedFilters = filters;
    });
  }

  function loadUsers() {
    return api.request('GET', '/users').then((users) => { vm.users = users; });
  }

  clearSession();

  vm.login = () => run(() => {
    const credentials = { ...vm.credentials };
    vm.credentials.password = '';
    return api.login(credentials).then((profile) => {
      vm.profile = profile;
      return loadPieces();
    });
  });

  vm.logout = () => run(() => {
    clearSession();
    return api.logout().then(() => {
      vm.notice = 'Wylogowano.';
    }, (error) => {
      throw new Error(`Wylogowano lokalnie, ale API nie potwierdziło zakończenia sesji. ${error.message}`);
    });
  });

  vm.openView = (view) => run(() => {
    vm.closePreview();
    vm.view = view;
    if (view === 'users') return loadUsers();
    vm.userDraft = null;
    return loadPieces(vm.pieces.page);
  });

  vm.filterPieces = () => run(() => {
    const { aktywny } = vm.filters;
    const filters = aktywny ? { aktywny } : {};
    vm.history = null;
    return loadPieces(1, filters);
  });

  vm.pageTo = (page) => run(() => {
    vm.history = null;
    return loadPieces(page);
  });

  function openEditor(piece) {
    vm.pieceDraft = { ...piece, uploads: {}, removals: {} };
  }

  vm.newPiece = () => openEditor({ nazwa: '', kawalek: '', aktywny: true, pliki: {} });
  vm.editPiece = (id) => run(() => api.request('GET', piecePath(id)).then(openEditor));
  vm.needsPieceText = (draft) => !mediaSlots.some(({ name }) => (
    draft.uploads[name] || (draft.pliki[name] && !draft.removals[name])
  ));
  vm.savePiece = () => run(() => {
    const { id, nazwa, kawalek, aktywny, uploads, removals } = vm.pieceDraft;
    const fields = { nazwa, aktywny, kawalek: kawalek ?? '' };
    for (const { name } of mediaSlots) {
      if (removals[name]) fields[`usun_${name}`] = true;
    }
    let data = fields;
    if (mediaSlots.some(({ name }) => uploads[name])) {
      data = new $window.FormData();
      for (const [field, value] of Object.entries(fields)) data.append(field, value);
      for (const { name } of mediaSlots) {
        if (uploads[name]) data.append(name, uploads[name]);
      }
    }
    return api.request(id ? 'PATCH' : 'POST', id ? piecePath(id) : '/pieces', {
      data
    }).then(() => {
      vm.pieceDraft = null;
      if (vm.history?.id === id) vm.history = null;
      vm.notice = 'Zapisano kawałek.';
      return loadPieces(id ? vm.pieces.page : 1);
    });
  });

  vm.previewPiece = (piece) => run(() => {
    vm.closePreview();
    const files = mediaSlots.filter(({ name }) => piece.pliki[name])
      .map((slot) => ({ slot, filename: piece.pliki[slot.name].nazwa }));
    const preview = { piece, files };
    vm.preview = preview;
    // Kolejność zapobiega równoczesnemu odświeżaniu tokenu dla obu plików.
    return files.reduce((pending, file) => pending.then(() => {
      if (vm.preview !== preview) return;
      return api.request('GET', `${piecePath(piece.id)}/file/${file.slot.name}`, { responseType: 'blob' })
        .then((blob) => {
          if (!blob?.size || !file.slot.mimes.includes(blob.type)) {
            throw new Error('API nie zwróciło pliku w oczekiwanym formacie.');
          }
          if (vm.preview === preview) file.url = $window.URL.createObjectURL(blob);
        }).catch((error) => {
          if (!api.hasSession()) throw error;
          file.error = error.message;
        });
    }), $q.resolve());
  });
  vm.downloadPreview = (file) => {
    const link = $window.document.createElement('a');
    link.href = file.url;
    link.download = file.filename;
    link.click();
  };

  vm.deactivate = (id) => {
    if (!$window.confirm('Dezaktywować kawałek? Pozostanie on w bazie.')) return;
    return run(() => api.request('DELETE', piecePath(id)).then(() => {
      if (vm.pieceDraft?.id === id) vm.pieceDraft = null;
      vm.notice = 'Dezaktywowano kawałek.';
      return loadPieces(vm.pieces.page);
    }));
  };

  vm.showHistory = (id) => run(() => api.request('GET', `${piecePath(id)}/history`).then((entries) => {
    vm.history = { id, entries };
  }));

  vm.newUser = () => { vm.userDraft = { username: '', email: '', role: 'user', password: '' }; };
  vm.editUser = (user) => { vm.userDraft = { ...user, password: '' }; };
  vm.saveUser = () => run(() => {
    const { id, username, email, role, active, password } = vm.userDraft;
    vm.userDraft.password = '';
    let data = { username, email, role, password };
    if (id) {
      const original = vm.users.find((user) => user.id === id);
      data = {};
      if (role !== original.role) data.role = role;
      if (active !== original.active) data.active = active;
      if (password) data.password = password;
      if (!Object.keys(data).length) throw new Error('Nie zmieniono danych konta.');
    }
    return api.request(id ? 'PATCH' : 'POST', id ? `/users/${encodeURIComponent(id)}` : '/users', {
      data
    }).then(() => {
      vm.userDraft = null;
      vm.notice = 'Zapisano konto.';
      return loadUsers();
    });
  });
}

const angular = window.angular;
angular.module('workflowpieces', [])
  .factory('api', ['$http', '$q', createApi])
  .controller('AppController', ['api', '$q', '$window', AppController])
  .directive('pieceFile', () => ({
    require: 'ngModel',
    link(scope, element, attrs, model) {
      function selectFile() {
        const file = element[0].files[0];
        scope.$evalAsync(() => model.$setViewValue(file));
      }
      element.on('change', selectFile);
      scope.$on('$destroy', () => element.off('change', selectFile));
    }
  }));
angular.bootstrap(document, ['workflowpieces'], { strictDi: true });
