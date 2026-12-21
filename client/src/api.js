export async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  let body = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!res.ok) {
    const err = new Error((body && body.error) || `Request failed (${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

export const api = {
  // auth
  login: (username, password) => request('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),

  post: (path,data) => request('/quotes'+path,{method:'POST',body:JSON.stringify(data)}),
  // quotes
  createQuote: () => request('/quotes', { method: 'POST' }),
  listQuotes: () => request('/quotes'),
  getQuote: (id) => request(`/quotes/${id}`),
  deleteQuote: (id,version) => request(`/quotes/${id}`, { method: 'DELETE', body:JSON.stringify({version}) }),
  settings: () => request('/quotes/settings'),
  worker: data => request('/quotes/workers',{method:'POST',body:JSON.stringify(data)}),
  businessProfile: data => request('/quotes/business-profile',{method:'POST',body:JSON.stringify(data)}),
  save: q => request('/quotes/'+q.id,{method:'PUT',body:JSON.stringify({
    ...q,receipts:undefined,purchased:undefined,actual:undefined,invoices:undefined,chatHistory:undefined,materials:q.materials.map(({searchCandidates,searchReport,...m})=>m)
  })}),
  chat: (id,message,plan) => request('/quotes/'+id+'/chat',{method:'POST',body:JSON.stringify({message,plan})}),
  listInvoices: id => request(`/quotes/${id}/invoices`),
  createInvoiceDraft: (id,version) => request(`/quotes/${id}/invoices`,{method:'POST',body:JSON.stringify({version})}),
  updateInvoiceDraft: (id,invoiceId,patch) => request(`/quotes/${id}/invoices/${invoiceId}`,{method:'PATCH',body:JSON.stringify(patch)}),
  issueInvoice: (id,invoiceId) => request(`/quotes/${id}/invoices/${invoiceId}/issue`,{method:'POST'}),
  deleteInvoiceDraft: (id,invoiceId) => request(`/quotes/${id}/invoices/${invoiceId}`,{method:'DELETE'}),
  intakeChat: (id,message,version) => request('/quotes/'+id+'/intake-chat',{method:'POST',body:JSON.stringify({message,version})}),
  reopen: id => request('/quotes/'+id+'/reopen',{method:'POST'}),
  searchMaterialPrice: (id, materialId) => request(`/quotes/${id}/materials/${materialId}/search`, { method: 'POST' }),
  getTotals: (id) => request(`/quotes/${id}/totals`),
  finalize: (id) => request(`/quotes/${id}/finalize`, { method: 'POST' }),
  getCustomerView: (id) => request(`/quotes/${id}/customer-view`),
};
