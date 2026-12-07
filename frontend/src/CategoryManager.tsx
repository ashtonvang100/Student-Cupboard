import { Popup } from './Popup';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {ChevronRight, Search, Tag, X} from 'lucide-react';
import {allPages, request} from './api';

type Category = {id: number; name: string; description: string | null};

export function CategoryManager({token, onChanged}: {token: string; onChanged: () => void}) {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [query, setQuery] = useState('');
  const [formMode, setFormMode] = useState<number | 'add' | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [removing, setRemoving] = useState<Category | null>(null);
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialogOpen = formMode !== null || removing !== null;
  const nameInput = useRef<HTMLInputElement>(null);
  const destinationInput = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialogOpen) {
      dialog.close();
      return;
    }
    if (!dialog.open) dialog.showModal();
    if (window.matchMedia('(max-width:700px), (pointer:coarse)').matches) closeButton.current?.focus({preventScroll:true});
    else if (removing) destinationInput.current?.focus();
    else nameInput.current?.focus();
  }, [dialogOpen, removing]);

  useEffect(() => {
    const controller = new AbortController();
    allPages('/categories', token, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setCategories(rows); })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [token, loadAttempt]);

  const resetForm = () => {
    setFormMode(null);
    setName('');
    setDescription('');
  };

  function closeDialog() {
    if (busy) return;
    resetForm();
    setRemoving(null);
    setError('');
  }

  function editCategory(row: Category) {
    setFormMode(row.id);
    setName(row.name);
    setDescription(row.description ?? '');
    setError('');
    setNotice('');
  }

  async function change(action: () => Promise<string>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await action());
      onChanged();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const editedCategory = categories?.find(row => row.id === formMode);
  const categoryName = name.trim();
  const categoryDescription = description.trim() || null;
  const hasChanges = editedCategory !== undefined && (
    categoryName !== editedCategory.name ||
    categoryDescription !== editedCategory.description
  );
  const canSave = categoryName.length > 0 && (formMode === 'add' || hasChanges);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || removing || formMode === null || !canSave) return;
    const adding = formMode === 'add';
    void change(async () => {
      const result = await request(adding ? '/categories' : `/categories/${formMode}`, token, undefined, {
        method: adding ? 'POST' : 'PATCH',
        body: {name: categoryName, description: categoryDescription},
      });
      const saved: Category = result.data;
      setCategories(rows => adding ? [...(rows ?? []), saved] : (rows ?? []).map(row => row.id === saved.id ? saved : row));
      if (adding) setQuery('');
      resetForm();
      return adding ? 'Category added.' : 'Category updated.';
    });
  }

  function remove() {
    if (!removing || busy) return;
    void change(async () => {
      const query = destination ? `?moveTo=${destination}` : '';
      try {
        await request(`/categories/${removing.id}${query}`, token, undefined, {method: 'DELETE'});
      } catch (error) {
        if (error instanceof Error && error.message === 'Route not found') {
          throw new Error('This backend does not have category removal enabled. Restart the local app with the latest code, then try again.');
        }
        throw error;
      }
      setCategories(rows => (rows ?? []).filter(row => row.id !== removing.id));
      if (formMode === removing.id) resetForm();
      setRemoving(null);
      return 'Category removed.';
    });
  }

  const search = query.trim().toLowerCase();
  const visibleCategories = categories?.filter(row =>
    row.name.toLowerCase().includes(search)
  ) ?? [];

  return <section className="panel inventory-overview" aria-labelledby="categories-heading">
    <div className="inventory-heading">
      <div>
        <h2 id="categories-heading">Categories</h2>
        <p>Organize inventory products by category.</p>
      </div>
      <button type="button" className="secondary" aria-haspopup="dialog" disabled={categories === null || busy || removing !== null || formMode === 'add'} onClick={() => {
        resetForm();
        setFormMode('add');
        setError('');
        setNotice('');
      }}>Add category</button>
    </div>
    {!dialogOpen && error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {categories === null ? (error
      ? <button className="secondary" onClick={() => {setError(''); setLoadAttempt(attempt => attempt + 1);}}>Retry</button>
      : <p role="status">Loading categories…</p>) : <>
      <div className="search inventory-search">
        <Search aria-hidden="true"/>
        <input aria-label="Search categories" placeholder="Search by category name" value={query} onChange={event => setQuery(event.target.value)}/>
        {query && <button type="button" aria-label="Clear category search" onClick={() => setQuery('')}><X size={17}/></button>}
      </div>
      <div className="inventory-scroll" role="region" aria-label="Category list" tabIndex={0}>
        {visibleCategories.length === 0 ? <p>{categories.length ? 'No categories match that search.' : 'No categories yet.'}</p> : <ul className="inventory-list category-management-list">
          {visibleCategories.map(row => <li className="inventory-row" key={row.id}>
            <button type="button" className="inventory-product category-row-button" aria-haspopup="dialog" disabled={busy} onClick={() => editCategory(row)}>
              <span className="inventory-row-icon"><Tag size={20} aria-hidden="true"/></span>
              <span className="inventory-row-text"><strong>{row.name}</strong></span>
              <span className="inventory-row-arrow" aria-hidden="true"><ChevronRight/></span>
            </button>
          </li>)}
        </ul>}
      </div>
    </>}
    <Popup className="inventory-dialog" ref={dialogRef} aria-labelledby="category-dialog-title" onCancel={event => {
      event.preventDefault();
      closeDialog();
    }}>
      {dialogOpen && <div className="detail-body">
        <button type="button" className="close" ref={closeButton} aria-label="Close category window" disabled={busy} onClick={closeDialog}><X size={18}/></button>
        <h2 id="category-dialog-title" className="category-dialog-title">
          {removing ? `Remove ${removing.name}?` : formMode === 'add' ? 'New category' : 'Edit category'}
        </h2>
        {error && <p className="error" role="alert">{error}</p>}
        {removing ? <>
          <p>If this category contains products, choose where to move them first.</p>
          <label className="field">Move products to<select ref={destinationInput} value={destination} disabled={busy} onChange={event => setDestination(event.target.value)}>
            <option value="">Remove only if empty</option>
            {categories?.filter(row => row.id !== removing.id).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
          <div className="category-management-actions">
            <button type="button" className="primary" disabled={busy} onClick={remove}>Confirm removal</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => {setRemoving(null); setError('');}}>Back to category</button>
          </div>
        </> : <form onSubmit={save}>
          <fieldset disabled={busy} className="category-form-fields">
            <div className="inventory-product-fields">
              <label className="field">Name<input ref={nameInput} required maxLength={120} value={name} onChange={event => setName(event.target.value)}/></label>
            </div>
            <label className="field">Description (optional)
              <textarea rows={4} maxLength={4000} value={description} onChange={event => setDescription(event.target.value)}/>
            </label>
            <div className="category-management-actions">
              <button type="submit" className="primary" disabled={!canSave}>{formMode === 'add' ? 'Create category' : 'Save changes'}</button>
              {editedCategory && <button type="button" className="secondary inventory-delete-button" onClick={() => {
                setRemoving(editedCategory);
                setDestination('');
                setError('');
              }}>Remove category</button>}
            </div>
          </fieldset>
        </form>}
      </div>}
    </Popup>
  </section>;
}
