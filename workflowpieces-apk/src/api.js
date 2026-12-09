function apiError({ status, data }) {
  const error = data?.error;
  let message;
  if (typeof error === 'string') {
    message = error;
  } else if (error?.fieldErrors || error?.formErrors) {
    const fields = Object.entries(error.fieldErrors ?? {}).map(
      ([field, errors]) => `${field}: ${errors.join(' ')}`
    );
    message = [...(error.formErrors ?? []), ...fields].join(' ');
  }
  if (!message) {
    message = status > 0
      ? `API nie zwróciło oczekiwanej odpowiedzi (HTTP ${status}).`
      : 'Nie można połączyć się z API.';
  }
  return Object.assign(new Error(message), { status, code: data?.code });
}

export function createApi($http, $q) {
  let tokens;

  function send(method, path, { data, params, accessToken, responseType } = {}) {
    const headers = accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
    if (data instanceof FormData) headers['Content-Type'] = undefined;
    return $http({ method, url: `/api${path}`, headers, data, params, ...(responseType && { responseType }) }).then(
      (response) => response.data,
      (response) => { throw apiError(response); }
    );
  }

  function setTokens(data) {
    if (typeof data?.accessToken !== 'string' || !data.accessToken ||
        typeof data.refreshToken !== 'string' || !data.refreshToken) {
      throw new Error('API nie zwróciło tokenów sesji.');
    }
    tokens = { accessToken: data.accessToken, refreshToken: data.refreshToken };
  }

  function request(method, path, options) {
    if (!tokens) return $q.reject(new Error('Brak sesji. Zaloguj się ponownie.'));
    const sendWithToken = () => send(method, path, { ...options, accessToken: tokens.accessToken });
    return sendWithToken().catch((error) => {
      if (error.status !== 401) throw error;
      return send('POST', '/auth/refresh', { data: { refreshToken: tokens.refreshToken } })
        .then(setTokens)
        .then(sendWithToken)
        .catch((retryError) => {
          if (retryError.status !== 401) throw retryError;
          tokens = undefined;
          throw new Error('Sesja wygasła. Zaloguj się ponownie.');
        });
    });
  }

  function login(credentials) {
    return send('POST', '/auth/login', { data: credentials })
      .then(setTokens)
      .then(() => request('GET', '/auth/me'))
      .catch((error) => {
        tokens = undefined;
        throw error;
      });
  }

  function logout() {
    const refreshToken = tokens?.refreshToken;
    tokens = undefined;
    return refreshToken ? send('POST', '/auth/logout', { data: { refreshToken } }) : $q.resolve();
  }

  return { login, logout, request, hasSession: () => Boolean(tokens) };
}
