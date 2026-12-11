import 'angular/angular.js';
import { createApi } from './api.js';
import { prepareFilmUpload } from './film-upload.js';
import './styles.css';

function AppController(api, $q, $scope, $window, $timeout) {
  const vm = this;
  const pageSize = 20;
  const piecePath = (id) => `/pieces/${encodeURIComponent(id)}`;
  const inlineGallery = () => $window.document.getElementById('piece-gallery');
  const galleryLightbox = () => $window.document.getElementById('gallery-lightbox');
  const imageTypes = ['image/jpeg', 'image/png', 'image/apng', 'image/gif', 'image/webp'];
  const filmTypes = ['video/mp4', 'video/webm'];
  let appliedFilters;
  let filterTimer;
  let filterPending = false;
  let filterRevision = 0;
  vm.imageAccept = imageTypes.join(',');
  vm.filmAccept = filmTypes.join(',');
  vm.maxPieceImages = 10;

  function releasePreviewFile(file) {
    if (!file?.url) return;
    $window.URL.revokeObjectURL(file.url);
    delete file.url;
    delete file.failed;
  }

  vm.closeLightbox = () => galleryLightbox()?.close();
  vm.closePreview = () => {
    const hadPreview = Boolean(vm.preview);
    vm.closeLightbox();
    releasePreviewFile(vm.preview?.images[vm.preview.index]);
    releasePreviewFile(vm.preview?.film);
    vm.preview = null;
    if (hadPreview) applyPieceFilters();
  };

  function clearWorkspace() {
    vm.closePreview();
    if (filterTimer) $timeout.cancel(filterTimer);
    filterTimer = null;
    filterPending = false;
    filterRevision++;
    vm.filtering = false;
    vm.view = 'pieces';
    vm.filters = { aktywny: '', category_id: null, nazwa: '', tagSelection: {} };
    appliedFilters = {};
    vm.pieces = { data: [], page: 1, limit: pageSize, total: 0 };
    vm.pieceNamePattern = null;
    vm.pieceDraft = null;
    vm.users = [];
    vm.userDraft = null;
    vm.categories = [];
    vm.categoryDraft = null;
    vm.tags = [];
    vm.tagDraft = null;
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
      if (filterPending && vm.profile && vm.view === 'pieces') applyPieceFilters();
    });
  }

  function loadPieces(page = 1, filters = appliedFilters, isCurrent = () => true) {
    return api.request('GET', '/pieces', { params: { ...filters, page, limit: pageSize } }).then((result) => {
      if (!isCurrent()) return;
      const lastPage = Math.max(1, Math.ceil(result.total / result.limit));
      if (result.page > lastPage) return loadPieces(lastPage, filters, isCurrent);
      if (!Number.isInteger(result.maxNameLength) || result.maxNameLength < 1) {
        throw new Error('API nie zwróciło prawidłowego limitu długości nazwy kawałka.');
      }
      vm.closePreview();
      vm.pieceNamePattern = new RegExp(`^.{0,${result.maxNameLength}}$`, 'su');
      vm.pieces = result;
      appliedFilters = filters;
    });
  }

  function loadUsers() {
    return api.request('GET', '/users').then((users) => { vm.users = users; });
  }

  function loadCategories() {
    return api.request('GET', '/categories').then((categories) => {
      vm.categories = categories;
      const hasCategory = (id) => categories.some((category) => category.id === id);
      if (vm.filters.category_id && !hasCategory(vm.filters.category_id)) vm.filters.category_id = null;
      if (appliedFilters.category_id && !hasCategory(appliedFilters.category_id)) {
        delete appliedFilters.category_id;
        if (vm.view === 'pieces') return loadPieces();
      }
    });
  }

  function loadTags() {
    return api.request('GET', '/tags').then((tags) => {
      vm.tags = tags;
      const ids = new Set(tags.map((tag) => tag.id));
      for (const id of Object.keys(vm.filters.tagSelection)) {
        if (!ids.has(id)) delete vm.filters.tagSelection[id];
      }
      if (appliedFilters.tag_ids) {
        const selected = appliedFilters.tag_ids.split(',').filter((id) => ids.has(id));
        if (selected.length !== appliedFilters.tag_ids.split(',').length) {
          if (selected.length) appliedFilters.tag_ids = selected.join(',');
          else delete appliedFilters.tag_ids;
          if (vm.view === 'pieces') return loadPieces();
        }
      }
    });
  }

  clearSession();

  vm.login = () => run(() => {
    const credentials = { ...vm.credentials };
    vm.credentials.password = '';
    return api.login(credentials).then((profile) => {
      vm.profile = profile;
      return loadPieces().then(loadCategories).then(loadTags);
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
    if (view === 'categories') return loadCategories();
    vm.categoryDraft = null;
    if (view === 'tags') return loadTags();
    vm.tagDraft = null;
    return loadPieces(vm.pieces.page).then(loadCategories).then(loadTags);
  });

  function applyPieceFilters() {
    if (vm.busy || !filterPending || !vm.profile || vm.view !== 'pieces' || vm.preview || vm.pieceDraft) return;
    filterPending = false;
    const { aktywny, category_id, nazwa, tagSelection } = vm.filters;
    const filters = aktywny ? { aktywny } : {};
    if (category_id) filters.category_id = category_id;
    if (nazwa) filters.nazwa = nazwa;
    const tagIds = vm.tags.filter((tag) => tagSelection[tag.id]).map((tag) => tag.id);
    if (tagIds.length) filters.tag_ids = tagIds.join(',');
    const revision = filterRevision;
    return run(() => {
      vm.filtering = true;
      return loadPieces(1, filters, () => revision === filterRevision).finally(() => {
        vm.filtering = false;
      });
    });
  }

  vm.filterPieces = (debounce = false) => {
    filterRevision++;
    if (filterTimer) $timeout.cancel(filterTimer);
    filterTimer = null;
    if (debounce) {
      filterPending = false;
      filterTimer = $timeout(() => {
        filterTimer = null;
        filterPending = true;
        applyPieceFilters();
      }, 250);
    } else {
      filterPending = true;
      applyPieceFilters();
    }
  };

  vm.pageTo = (page) => run(() => loadPieces(page));

  function pauseFilter() {
    if (!filterTimer) return;
    $timeout.cancel(filterTimer);
    filterTimer = null;
    filterPending = true;
  }

  function openEditor(piece) {
    const tagSelection = Object.fromEntries(piece.tagi.map((tag) => [tag.id, true]));
    vm.pieceDraft = { ...piece, tagSelection, imageUploads: [], removeImages: {}, removeFilm: false };
    vm.closePreview();
    pauseFilter();
  }

  vm.cancelPiece = () => {
    vm.pieceDraft = null;
    applyPieceFilters();
  };
  vm.newPiece = () => openEditor({ nazwa: '', kawalek: '', category_id: null, aktywny: true, tagi: [], pliki: { obrazy: [], film: null } });
  vm.editPiece = (id) => run(() => api.request('GET', piecePath(id)).then((piece) =>
    loadTags().then(() => openEditor(piece))));
  vm.imageCount = (draft) => draft.imageUploads.length +
    draft.pliki.obrazy.filter(({ id }) => !draft.removeImages[id]).length;
  vm.needsPieceText = (draft) => !vm.imageCount(draft) && !draft.filmUpload && (!draft.pliki.film || draft.removeFilm);
  vm.savePiece = () => run(() => {
    const { id, nazwa, kawalek, category_id, aktywny, tagSelection, pliki, imageUploads, removeImages, filmUpload, removeFilm } = vm.pieceDraft;
    return $q.resolve(filmUpload && prepareFilmUpload(filmUpload)).then((film) => {
      const removedIds = pliki.obrazy.filter((image) => removeImages[image.id]).map((image) => image.id);
      const tag_ids = vm.tags.filter((tag) => tagSelection[tag.id]).map((tag) => tag.id);
      const fields = { nazwa, category_id, aktywny, kawalek: kawalek ?? '', tag_ids };
      if (removeFilm) fields.usun_film = true;
      let data = fields;
      if (imageUploads.length || film) {
        data = new $window.FormData();
        for (const [field, value] of Object.entries(fields)) data.append(field, field === 'tag_ids' ? JSON.stringify(value) : value);
        for (const id of removedIds) data.append('usun_obrazy', id);
        for (const image of imageUploads) data.append('obraz', image);
        if (film) data.append('film', film);
      } else if (removedIds.length) {
        fields.usun_obrazy = removedIds;
      }
      return api.request(id ? 'PATCH' : 'POST', id ? piecePath(id) : '/pieces', { data });
    }).then(() => {
      vm.pieceDraft = null;
      vm.notice = 'Zapisano kawałek.';
      return loadPieces(id ? vm.pieces.page : 1);
    });
  });

  vm.previewPiece = (piece) => run(() => {
    vm.closePreview();
    const { obrazy, film } = piece.pliki;
    vm.preview = { piece, images: obrazy.map((image) => ({ ...image })), film: film && { ...film }, index: 0 };
    pauseFilter();
  });

  function activeGallery() {
    return vm.preview?.lightboxOpen ? $window.document.getElementById('lightbox-gallery') : inlineGallery();
  }

  function scrollToPhoto(gallery, index, behavior = 'auto') {
    gallery.scrollTo({ left: index * gallery.clientWidth, behavior });
  }

  vm.openLightbox = () => {
    const dialog = galleryLightbox();
    dialog.showModal();
    vm.preview.lightboxOpen = true;
    scrollToPhoto(activeGallery(), vm.preview.index, 'instant');
  };
  vm.resumeGallery = () => {
    const preview = vm.preview;
    const gallery = inlineGallery();
    if (!preview?.lightboxOpen || !gallery || galleryLightbox()?.open) return;
    // Najpierw zsynchronizuj pozycję ukrytej galerii, dopiero potem obsłuż jej przewijanie.
    scrollToPhoto(gallery, preview.index, 'instant');
    preview.lightboxOpen = false;
    (gallery.children[preview.index]?.querySelector('.gallery-enlarge') ?? gallery).focus({ preventScroll: true });
  };
  vm.lightboxKey = (event) => {
    if (!galleryLightbox()?.open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      vm.closeLightbox();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    vm.scrollGallery(event.key === 'ArrowLeft' ? -1 : 1);
  };
  vm.lightboxBackdrop = (event) => {
    if (event.target !== event.currentTarget) return;
    const { top, bottom, left, right } = event.currentTarget.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
      vm.closeLightbox();
    }
  };
  vm.scrollGallery = (step) => {
    const index = vm.preview.index + step;
    if (index >= 0 && index < vm.preview.images.length) scrollToPhoto(activeGallery(), index);
  };
  vm.updateGallery = (gallery) => {
    const preview = vm.preview;
    if (!preview || gallery !== activeGallery() || !gallery.clientWidth) return;
    const page = Math.round(gallery.scrollLeft / gallery.clientWidth);
    const index = Math.min(preview.images.length - 1, Math.max(0, page));
    if (index === preview.index) return;
    releasePreviewFile(preview.images[preview.index]);
    preview.index = index;
  };

  // Pobieraj tylko bieżący obraz, bez równoległego odświeżania sesji.
  $scope.$watch(() => {
    const preview = vm.preview;
    if (vm.busy || !preview) return;
    return [preview.images[preview.index], preview.film].find((file) => file && !file.url && !file.error);
  }, (file) => {
    if (!file) return;
    const preview = vm.preview;
    const isFilm = file === preview.film;
    run(() => api.request('GET', `${piecePath(preview.piece.id)}/file/${encodeURIComponent(file.id)}`, {
      responseType: 'blob'
    }).then((blob) => {
      if (!blob?.size || !(isFilm ? filmTypes : imageTypes).includes(blob.type)) {
        throw new Error('API nie zwróciło pliku w oczekiwanym formacie.');
      }
      if (vm.preview === preview && (isFilm || file === preview.images[preview.index])) {
        file.url = $window.URL.createObjectURL(blob);
      }
    }).catch((error) => {
      if (!api.hasSession()) throw error;
      file.error = error.message;
    }));
  });
  vm.downloadPreview = (file) => {
    const link = $window.document.createElement('a');
    link.href = file.url;
    link.download = file.nazwa;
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

  vm.deletePiece = ({ id, nazwa }) => {
    if (!$window.confirm(`Trwale usunąć kawałek "${nazwa}" wraz z załącznikami i historią? Tej operacji nie można cofnąć.`)) return;
    return run(() => api.request('DELETE', `${piecePath(id)}/permanent`).then(() => null, (error) => {
      if (error.code !== 'PIECE_FILE_CLEANUP_FAILED') throw error;
      return error;
    }).then((cleanupError) => {
      if (vm.pieceDraft?.id === id) vm.pieceDraft = null;
      if (vm.preview?.piece.id === id) vm.closePreview();
      if (cleanupError) vm.error = cleanupError.message;
      else vm.notice = 'Usunięto kawałek.';
      return loadPieces(vm.pieces.page).catch((error) => {
        if (cleanupError) throw new Error(`${cleanupError.message} ${error.message}`);
        throw error;
      });
    }));
  };

  vm.newCategory = () => { vm.categoryDraft = { nazwa: '' }; };
  vm.editCategory = (category) => { vm.categoryDraft = { ...category }; };
  vm.saveCategory = () => run(() => {
    const { id, nazwa } = vm.categoryDraft;
    return api.request(id ? 'PATCH' : 'POST', id ? `/categories/${encodeURIComponent(id)}` : '/categories', {
      data: { nazwa }
    }).then(() => {
      vm.categoryDraft = null;
      vm.notice = 'Zapisano kategorię.';
      return loadCategories();
    });
  });
  vm.deleteCategory = ({ id, nazwa }) => {
    if (!$window.confirm(`Usunąć kategorię "${nazwa}"?`)) return;
    return run(() => api.request('DELETE', `/categories/${encodeURIComponent(id)}`).then(() => {
      if (vm.categoryDraft?.id === id) vm.categoryDraft = null;
      vm.notice = 'Usunięto kategorię.';
      return loadCategories();
    }));
  };

  vm.newTag = () => { vm.tagDraft = { nazwa: '' }; };
  vm.editTag = (tag) => { vm.tagDraft = { ...tag }; };
  vm.saveTag = () => run(() => {
    const { id, nazwa } = vm.tagDraft;
    return api.request(id ? 'PATCH' : 'POST', id ? `/tags/${encodeURIComponent(id)}` : '/tags', {
      data: { nazwa }
    }).then(() => {
      vm.tagDraft = null;
      vm.notice = 'Zapisano tag.';
      return loadTags();
    });
  });
  vm.deleteTag = ({ id, nazwa }) => {
    if (!$window.confirm(`Usunąć tag "${nazwa}"?`)) return;
    return run(() => api.request('DELETE', `/tags/${encodeURIComponent(id)}`).then(() => {
      if (vm.tagDraft?.id === id) vm.tagDraft = null;
      vm.notice = 'Usunięto tag.';
      return loadTags();
    }));
  };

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
  .controller('AppController', ['api', '$q', '$scope', '$window', '$timeout', AppController])
  .directive('pieceFile', () => ({
    require: 'ngModel',
    link(scope, element, attrs, model) {
      function selectFile() {
        const input = element[0];
        const files = Array.from(input.files);
        input.value = '';
        if (!files.length) return;
        if (input.multiple) {
          scope.$evalAsync(() => model.$setViewValue([...model.$viewValue, ...files]));
        } else {
          scope.$evalAsync(() => model.$setViewValue(files[0]));
        }
      }
      element.on('change', selectFile);
      scope.$on('$destroy', () => element.off('change', selectFile));
    }
  }));
angular.bootstrap(document, ['workflowpieces'], { strictDi: true });
