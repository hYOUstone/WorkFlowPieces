import 'angular/angular.js';
import { createApi } from './api.js';
import './styles.css';

function AppController(api, $q, $window) {
  const vm = this;
  const pageSize = 20;
  const piecePath = (id) => `/pieces/${encodeURIComponent(id)}`;
  let appliedFilters;

  function clearWorkspace() {
    vm.view = 'pieces';
    vm.filters = { typ: '', aktywny: '' };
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
    vm.view = view;
    if (view === 'users') return loadUsers();
    vm.userDraft = null;
    return loadPieces(vm.pieces.page);
  });

  vm.filterPieces = () => run(() => {
    const { typ, aktywny } = vm.filters;
    const filters = {};
    if (typ) filters.typ = typ;
    if (aktywny) filters.aktywny = aktywny;
    vm.history = null;
    return loadPieces(1, filters);
  });

  vm.pageTo = (page) => run(() => {
    vm.history = null;
    return loadPieces(page);
  });

  vm.newPiece = () => { vm.pieceDraft = { nazwa: '', kawalek: '', typ: '', aktywny: true }; };
  vm.editPiece = (id) => run(() => api.request('GET', piecePath(id)).then((piece) => {
    vm.pieceDraft = piece;
  }));
  vm.savePiece = () => run(() => {
    const { id, nazwa, kawalek, typ, aktywny } = vm.pieceDraft;
    return api.request(id ? 'PATCH' : 'POST', id ? piecePath(id) : '/pieces', {
      data: { nazwa, kawalek, typ, aktywny }
    }).then(() => {
      vm.pieceDraft = null;
      if (vm.history?.id === id) vm.history = null;
      vm.notice = 'Zapisano kawałek.';
      return loadPieces(id ? vm.pieces.page : 1);
    });
  });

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
  .controller('AppController', ['api', '$q', '$window', AppController]);
angular.bootstrap(document, ['workflowpieces'], { strictDi: true });
