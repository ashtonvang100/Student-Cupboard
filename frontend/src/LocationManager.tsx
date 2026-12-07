import { Popup } from './Popup';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, MapPin, X } from 'lucide-react';
import { allPages, request } from './api';
import { displayStockCount } from './units';

type LocatedStock = {
  id: number;
  name: string;
  total: number;
  unit: string;
  areas: {area: string; quantity: number}[];
};

type LocationRow = {
  stock: LocatedStock;
  area: string | null;
  quantity: number;
  needsReconciliation: boolean;
};

export function LocationManager({ token, onMoved }: {token: string; onMoved: () => void}) {
  const [stocks, setStocks] = useState<LocatedStock[]>([]);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<LocationRow | null>(null);
  const [management, setManagement] = useState<{area: string; removing: boolean} | null>(null);
  const [destination, setDestination] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    allPages('/inventory/locations', token, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setStocks(rows); })
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, revision]);

  useEffect(() => {
    if ((editing || management) && !dialog.current?.open) dialog.current?.showModal();
    if (!editing && !management && dialog.current?.open) dialog.current.close();
  }, [editing, management]);

  const knownAreas = [...new Set(stocks.flatMap(stock => stock.areas.map(row => row.area)))].sort((a, b) => a.localeCompare(b));
  const groups = new Map<string | null, LocationRow[]>();
  function addRow(row: LocationRow) {
    const rows = groups.get(row.area) ?? [];
    rows.push(row);
    groups.set(row.area, rows);
  }
  for (const stock of stocks) {
    const unassigned = stock.total - stock.areas.reduce((sum, area) => sum + area.quantity, 0);
    for (const area of stock.areas) {
      if (area.quantity > 0) addRow({ stock, ...area, needsReconciliation: unassigned < 0 });
    }
    if (unassigned > 0) addRow({ stock, area: null, quantity: unassigned, needsReconciliation: false });
  }
  const locations = [...knownAreas, ...(groups.has(null) ? [null] : [])];
  const normalizedDestination = destination.trim().toLowerCase();
  const canMove = !!editing && !!normalizedDestination && normalizedDestination !== editing.area && !saving;

  async function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !canMove) return;
    setSaving(true);
    setActionError('');
    try {
      await request(`/inventory/${editing.stock.id}/locations/move`, token, undefined, {
        method: 'POST',
        body: { from: editing.area, to: normalizedDestination, quantity: editing.quantity },
      });
      setNotice(`${editing.stock.name} moved to ${normalizedDestination}.`);
      setEditing(null);
      setRevision(value => value + 1);
      onMoved();
    } catch (error) {
      setActionError((error as Error).message);
      setRevision(value => value + 1);
    } finally {
      setSaving(false);
    }
  }

  const canManage = !!management && !saving && (management.removing ||
    (!!normalizedDestination && normalizedDestination !== management.area));

  function closeDialog() {
    setEditing(null);
    setManagement(null);
  }

  async function saveLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!management || !canManage) return;
    const { area, removing } = management;
    setSaving(true);
    setActionError('');
    try {
      await request('/inventory/locations', token, undefined, {
        method: 'PATCH',
        body: { from: area, to: removing ? null : normalizedDestination },
      });
      setNotice(removing ? `${area} was removed.` : `${area} was renamed to ${normalizedDestination}.`);
      closeDialog();
      setRevision(value => value + 1);
      onMoved();
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel inventory-overview" aria-labelledby="locations-heading">
    <div className="inventory-heading">
      <div><h2 id="locations-heading">Locations</h2><p>Select a product to move its stock to another location.</p></div>
      <button type="button" className="secondary" disabled={loading || saving} onClick={() => setRevision(value => value + 1)}>Refresh</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {loadError ? <p className="error" role="alert">{loadError}</p> : loading ? <p role="status">Loading locations…</p> :
      <div className="inventory-scroll location-list" role="region" aria-label="Products by location" tabIndex={0}>
        {!locations.length && <p>No locations or stock to display.</p>}
        {locations.map(area => <section key={area === null ? 'unassigned' : `area:${area}`}>
          <header className="location-list-heading">
            <h3><MapPin size={16} aria-hidden="true"/>{area ?? 'Unassigned'}</h3>
            {area !== null && <button type="button" className="text-link" aria-label={`Edit location ${area}`}
              aria-haspopup="dialog" onClick={() => {
                setDestination(area);
                setActionError('');
                setNotice('');
                setManagement({area, removing: false});
              }}>Edit</button>}
          </header>
          {!groups.has(area) && <p className="location-empty">No stock at this location.</p>}
          {groups.get(area)?.sort((a, b) => a.stock.name.localeCompare(b.stock.name)).map(row =>
            <button className="inventory-row" type="button" key={row.stock.id} aria-haspopup="dialog"
              disabled={row.needsReconciliation} onClick={() => {
                setDestination('');
                setActionError('');
                setNotice('');
                setEditing(row);
              }}>
              <span className="inventory-row-text">
                <strong>{row.stock.name}</strong>
                {row.needsReconciliation && <small>Stock count needs reconciliation</small>}
              </span>
              <span className="location-row-end">{displayStockCount(row.quantity, row.stock.unit)}
                <span className="inventory-row-arrow" aria-hidden="true"><ChevronRight/></span>
              </span>
            </button>)}
        </section>)}
      </div>}
    <Popup className="inventory-dialog location-dialog" ref={dialog} aria-labelledby="move-location-heading"
      onCancel={event => { event.preventDefault(); if (!saving) closeDialog(); }}>
      {management && <form key={management.removing ? "remove" : "rename"} className="detail-body" onSubmit={saveLocation}>
        <div className="inventory-dialog-heading">
          <h2 id="move-location-heading">{management.removing ? 'Remove location' : 'Edit location'}</h2>
          <button type="button" className="close" autoFocus disabled={saving} aria-label="Close location window"
            onClick={closeDialog}><X size={18}/></button>
        </div>
        {management.removing ? <>
          <p>Remove <strong>{management.area}</strong>? Any stock here will move to Unassigned.</p>
          <button type="button" className="secondary" disabled={saving} onClick={() => {
            setActionError('');
            setManagement({...management, removing: false});
          }}>Back</button>
          <button type="submit" className="secondary inventory-delete-button" disabled={!canManage}>Remove location</button>
        </> : <>
          <label className="field">Location name
            <input value={destination} onChange={event => setDestination(event.target.value)}
              maxLength={120} disabled={saving} required/>
          </label>
          <button type="submit" className="primary" disabled={!canManage}>Save name</button>
          <button type="button" className="text-link inventory-delete-button" disabled={saving} onClick={() => {
            setActionError('');
            setManagement({...management, removing: true});
          }}>Remove location</button>
        </>}
        {actionError && <p className="error" role="alert">{actionError}</p>}
      </form>}
      {editing && <form className="detail-body" onSubmit={move}>
        <div className="inventory-dialog-heading">
          <h2 id="move-location-heading">Move stock</h2>
          <button type="button" className="close" autoFocus disabled={saving} aria-label="Close move window" onClick={() => setEditing(null)}><X size={18}/></button>
        </div>
        <p className="location-move-summary">
          <strong>{editing.stock.name}</strong> · {displayStockCount(editing.quantity, editing.stock.unit)}
          {' · From '}{editing.area ?? 'Unassigned'}
        </p>
        <label className="field">New location
          <input list="inventory-location-options" value={destination} onChange={event => setDestination(event.target.value)}
            placeholder="e.g. Shelf A" maxLength={120} autoComplete="off" disabled={saving} required/>
        </label>
        <datalist id="inventory-location-options">
          {knownAreas.filter(area => area !== editing.area).map(area => <option key={area} value={area}/>)}
        </datalist>
        <button type="submit" className="primary" disabled={!canMove}>{saving ? 'Moving…' : 'Move stock'}</button>
        {actionError && <p className="error" role="alert">{actionError}</p>}
      </form>}
    </Popup>
  </section>;
}
