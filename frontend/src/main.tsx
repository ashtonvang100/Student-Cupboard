import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Home,
  Compass,
  ShoppingBasket,
  Bell,
  User,
  Search,
  Heart,
  History,
  ChevronRight,
  ArrowRight,
  ArrowLeft,
  X,
  Leaf,
  Camera,
  LogOut,
  Utensils,
  Info,
  RefreshCw,
} from "lucide-react";
import {
  demoProducts,
  categories,
  categoryImages,
  images,
  Product,
} from "./data";
import { availability, mealIdeas } from "./domain.mjs";
import {
  checkBackendHealth,
  config,
  getCatalog,
  isDemo,
  type StaffCheckPath,
  type StaffCheckResults,
} from "./api";
import { StaffPhotos } from "./StaffPhotos";
import {
  StaffAuthDiagnostics,
  type StaffAuthAttempt,
} from "./StaffAuthDiagnostics";
import { signInDiagnosis, staffTokenFacts } from "./staff-auth-diagnostics.mjs";
const staffDiagnosticsEnabled =
  import.meta.env.VITE_STAFF_AUTH_DIAGNOSTICS === "1";
type Page = "home" | "browse" | "chat" | "updates" | "profile" | "scan";
const read = (key: string): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value)
      ? value.filter((v: unknown) => typeof v === "string")
      : [];
  } catch {
    return [];
  }
};
const save = (key: string, value: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};
const nav = [
  { id: "home", label: "Home", icon: Home },
  { id: "browse", label: "Explore", icon: Compass },
  { id: "chat", label: "FoodGenie", icon: Utensils },
  { id: "updates", label: "Updates", icon: Bell },
  { id: "profile", label: "Profile", icon: User },
] as const;
const categoryLabel = (name: string) => name.replace(/^Demo · /, "");
const imageFallback = (e: React.SyntheticEvent<HTMLImageElement>) => {
  e.currentTarget.onerror = null;
  e.currentTarget.src = "/food-placeholder.svg";
};
function App() {
  const refreshCatalog = async () => {
    setLoading(true);
    setError("");
    try {
      setProducts(await getCatalog(token));
      setToast("Inventory refreshed");
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      setLoading(false);
    }
  };
  const [entered, setEntered] = useState(isDemo);
  const [page, setPage] = useState<Page>("home");
  const [products, setProducts] = useState<Product[]>(
    isDemo ? demoProducts : [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState("");
  const [staffAuthAttempt, setStaffAuthAttempt] =
    useState<StaffAuthAttempt | null>(null);
  const [staffChecksPassed, setStaffChecksPassed] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [filter, setFilter] = useState("all");
  const [favorites, setFavorites] = useState<string[]>(
    read("cupboard-favorites"),
  );
  const [history, setHistory] = useState<string[]>(read("cupboard-history"));
  const [detail, setDetail] = useState<Product | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [toast, setToast] = useState("");
  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState("");
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    save("cupboard-favorites", favorites);
  }, [favorites]);
  useEffect(() => {
    save("cupboard-history", history);
  }, [history]);
  useEffect(() => {
    if (detail) dialog.current?.showModal();
    else dialog.current?.close();
  }, [detail]);
  const signIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isDemo) {
      setEntered(true);
      return;
    }
    if (signingIn) return;

    const staffToken = token.trim();
    const input = staffTokenFacts(token);
    const checks: StaffCheckResults = {};
    const reportCheck = (
      path: StaffCheckPath,
      result: NonNullable<StaffCheckResults[StaffCheckPath]>,
    ) => {
      checks[path] = result;
      if (staffDiagnosticsEnabled)
        setStaffAuthAttempt({ input, checks: { ...checks } });
    };
    const reportSummary = (passed: boolean) => {
      const summary = signInDiagnosis(input, checks, passed);
      if (staffDiagnosticsEnabled)
        setStaffAuthAttempt({ input, checks: { ...checks }, summary });
      else if (!passed) setSignInError(summary);
    };
    setSignInError("");
    setStaffChecksPassed(false);
    if (!staffToken) {
      reportSummary(false);
      return;
    }

    if (staffDiagnosticsEnabled) setStaffAuthAttempt({ input, checks: {} });
    setSigningIn(true);
    try {
      await checkBackendHealth(reportCheck);
      const catalog = await getCatalog(staffToken, undefined, reportCheck);
      setToken(staffToken);
      setProducts(catalog);
      setError("");
      reportSummary(true);
      if (staffDiagnosticsEnabled) setStaffChecksPassed(true);
      else setEntered(true);
    } catch {
      reportSummary(false);
    } finally {
      setSigningIn(false);
    }
  };
  const status = (p: Product) =>
    availability(p, Date.now(), config.staleAfterHours);
  const go = (p: Page) => {
    setPage(p);
    setFilter("all");
    setQuery("");
    setCategory("All");
    window.scrollTo(0, 0);
  };
  const open = (p: Product) => {
    setDetail(p);
    setHistory((h) => [p.id, ...h.filter((id) => id !== p.id)].slice(0, 30));
  };
  const favorite = (id: string) =>
    setFavorites((v) =>
      v.includes(id) ? v.filter((x) => x !== id) : [...v, id],
    );
  const shownCategories = isDemo
    ? categories
    : [...new Set(products.map((p) => p.category))];
  const nutrient = (n: number | null, unit = "") =>
    n === null ? "—" : `${n}${unit}`;
  const visible = products.filter(
    (p) =>
      p.name.toLowerCase().includes(query.toLowerCase()) &&
      (category === "All" || p.category === category) &&
      (filter === "all" ||
        (filter === "favorites" ? favorites : history).includes(p.id)),
  );
  const hasSampleInventory = isDemo || products.some((p) => p.sample);
  const ideas =
    page === "chat" ? mealIdeas(products, config.staleAfterHours, isDemo) : [];
  const productImage = (p: Product) =>
    p.sample ? categoryImages[categoryLabel(p.category)] || p.image : p.image;
  const card = (p: Product) => (
    <article className="card" key={p.id}>
      <button className="card-open" onClick={() => open(p)}>
        <img
          onError={imageFallback}
          src={productImage(p)}
          alt=""
          loading="lazy"
        />
        <div className="card-content">
          <span className="subtle">
            {p.sample || isDemo ? "Sample inventory" : "Student Cupboard"} ·{" "}
            {categoryLabel(p.category)}
          </span>
          <h3>{p.name}</h3>
          <div className="card-bottom">
            <span>Free</span>
            {p.sample ? (
              <span className="status unknown">{p.quantity} sample units</span>
            ) : (
              <span className={`status ${status(p).current ? "" : "unknown"}`}>
                {status(p).label}
              </span>
            )}
          </div>
        </div>
      </button>
      <button
        className={`favorite ${favorites.includes(p.id) ? "saved" : ""}`}
        aria-label={`${favorites.includes(p.id) ? "Remove" : "Save"} ${p.name} ${favorites.includes(p.id) ? "from" : "to"} favorites`}
        aria-pressed={favorites.includes(p.id)}
        onClick={() => favorite(p.id)}
      >
        <Heart />
      </button>
    </article>
  );
  const brand = (
    <div className="brand">
      <span className="brand-mark">
        <ShoppingBasket />
      </span>
      <span>
        student cupboard<small>FRESNO STATE</small>
      </span>
    </div>
  );
  if (!entered)
    return (
      <div className="auth">
        <div className="auth-art">
          <img
            onError={imageFallback}
            src={images.hero}
            alt="Fresh produce at a food market"
          />
          <div>
            <span className="eyebrow" style={{ color: "#e8eedf" }}>
              A LITTLE SUPPORT. A LOT OF POSSIBILITY.
            </span>
            <h2>
              Good food.
              <br />
              One less thing
              <br />
              to worry about.
            </h2>
            <p>Your campus cupboard, a little closer.</p>
          </div>
        </div>
        <main className="auth-main">
          <div className="auth-inner">
            {brand}
            <h1>Welcome to your cupboard</h1>
            <p>
              Find pantry favorites and a little inspiration for your next meal.
            </p>
            <form onSubmit={signIn}>
              {!isDemo && (
                <label className="field">
                  Staff access token
                  <input
                    type="password"
                    autoComplete="off"
                    value={token}
                    onChange={(e) => {
                      setToken(e.target.value);
                      setStaffChecksPassed(false);
                    }}
                    required={!staffDiagnosticsEnabled}
                    disabled={signingIn}
                    placeholder="Enter your staff access token"
                  />
                </label>
              )}
              {signInError && (
                <p className="error" role="alert">
                  {signInError}
                </p>
              )}
              <button className="primary" disabled={signingIn}>
                {isDemo
                  ? "Explore the demo"
                  : signingIn
                    ? "Checking staff access…"
                    : "Continue with staff access"}
                <ArrowRight size={16} />
              </button>
            </form>
            {staffDiagnosticsEnabled && !isDemo && (
              <>
                <StaffAuthDiagnostics attempt={staffAuthAttempt} />
                {staffChecksPassed && (
                  <button className="primary" onClick={() => setEntered(true)}>
                    Open Student Cupboard
                  </button>
                )}
              </>
            )}
            <div className="divider">student access</div>
            <button className="secondary" disabled>
              Campus sign-in · coming soon
            </button>
            <p className="auth-note">
              {isDemo
                ? "You’re viewing a demo. No account is created and no personal information is collected."
                : "Student sign-in and Google / Apple authentication are not available in the documented backend. Staff tokens stay in memory for this session."}
            </p>
          </div>
        </main>
      </div>
    );
  return (
    <>
      <div className="shell">
        <aside className="sidebar">
          {brand}
          <nav className="nav" aria-label="Main navigation">
            {nav.map((n) => (
              <button
                key={n.id}
                className={page === n.id ? "active" : ""}
                onClick={() => go(n.id)}
              >
                <n.icon />
                {n.label}
              </button>
            ))}
          </nav>
          <div className="sidebar-foot">
            <Leaf size={20} />
            <strong>A little food. A lot of care.</strong>For our Fresno State
            community.
            <button
              className="text-link"
              style={{ marginTop: 18 }}
              onClick={() => go("scan")}
            >
              <Camera size={15} />
              Staff photo workflow
            </button>
          </div>
        </aside>
        <main className="workspace">
          <header className="topbar">
            <div>
              <span className="eyebrow">
                THE AMENDOLA FAMILY STUDENT CUPBOARD
              </span>
              <h1>
                {
                  {
                    home: "Good food starts here.",
                    browse: "Find your next favorite.",
                    chat: "What can I make?",
                    updates: "Cupboard updates.",
                    profile: "Make yourself at home.",
                    scan: "A fresh look at the shelves.",
                  }[page]
                }
              </h1>
            </div>
            <div className="top-actions">
              {isDemo && <span className="demo-tag">Demo mode</span>}
              <button
                className="icon-button"
                aria-label="View updates"
                onClick={() => go("updates")}
              >
                <Bell />
              </button>
              <button
                className="avatar"
                aria-label="Open profile"
                onClick={() => go("profile")}
              >
                SC
              </button>
            </div>
          </header>
          {(page === "home" || page === "browse") && (
            <>
              <label className="search">
                <Search />
                <input
                  aria-label="Search pantry items"
                  placeholder="Search the cupboard"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                  >
                    <X size={17} />
                  </button>
                )}
              </label>
              <div className="toolbar">
                <div className="chips">
                  <button
                    className={`chip ${filter === "favorites" ? "selected" : ""}`}
                    onClick={() =>
                      setFilter(filter === "favorites" ? "all" : "favorites")
                    }
                    aria-pressed={filter === "favorites"}
                  >
                    <Heart />
                    Favorites{favorites.length > 0 && ` · ${favorites.length}`}
                  </button>
                  <button
                    className={`chip ${filter === "history" ? "selected" : ""}`}
                    onClick={() =>
                      setFilter(filter === "history" ? "all" : "history")
                    }
                    aria-pressed={filter === "history"}
                  >
                    <History />
                    Recently viewed
                  </button>
                </div>
                <span className="subtle">A pantry for every Bulldog.</span>
              </div>
              {page === "home" &&
                !query &&
                filter === "all" &&
                category === "All" && (
                  <section className="hero">
                    <div className="hero-copy">
                      <span className="eyebrow">
                        YOUR CAMPUS. YOUR CUPBOARD.
                      </span>
                      <h2>
                        A full plate.
                        <br />A fresh start.
                      </h2>
                      <p>
                        Find everyday essentials and fresh inspiration. Here for
                        you, always free.
                      </p>
                      <button
                        className="text-link"
                        onClick={() => go("browse")}
                      >
                        Explore the cupboard
                        <ArrowRight />
                      </button>
                    </div>
                    <img
                      onError={imageFallback}
                      src={images.hero}
                      alt="A colorful selection of fresh market produce"
                    />
                  </section>
                )}
              {hasSampleInventory && (
                <div className="notice sample-notice">
                  <Info aria-hidden="true" />
                  <div>
                    <strong>Sample inventory</strong>
                    <p>
                      Sample quantities and nutrition are for demonstration
                      only.
                    </p>
                  </div>
                </div>
              )}
              {shownCategories.length > 0 && (
                <>
                  <div className="section-heading">
                    <h2>Browse by category</h2>
                    <button onClick={() => setCategory("All")}>
                      View all
                      <ChevronRight />
                    </button>
                  </div>
                  <div className="categories">
                    {shownCategories.map((c) => (
                      <button
                        className={`category ${category === c ? "selected" : ""}`}
                        key={c}
                        aria-pressed={category === c}
                        onClick={() => setCategory(category === c ? "All" : c)}
                      >
                        <img
                          onError={imageFallback}
                          src={
                            categoryImages[categoryLabel(c)] ||
                            "/food-placeholder.svg"
                          }
                          alt=""
                        />
                        {categoryLabel(c)}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="section-heading">
                <h2>
                  {filter === "favorites"
                    ? "Your favorites"
                    : filter === "history"
                      ? "Recently viewed"
                      : query
                        ? "Search results"
                        : category !== "All"
                          ? categoryLabel(category)
                          : page === "home"
                            ? "Inside the cupboard"
                            : "All pantry items"}
                </h2>
                {!loading && !error && (
                  <span className="subtle">
                    {visible.length} {visible.length === 1 ? "item" : "items"}
                  </span>
                )}
              </div>
              {loading ? (
                <div className="empty" role="status">
                  Loading the cupboard…
                </div>
              ) : error ? (
                <div className="error" role="alert">
                  {error}
                  <button className="text-link" onClick={() => go("profile")}>
                    Open profile
                    <ArrowRight />
                  </button>
                </div>
              ) : visible.length ? (
                <div className="cards">{visible.map(card)}</div>
              ) : (
                <div className="empty">
                  <ShoppingBasket />
                  <p>
                    {filter === "favorites"
                      ? "Your favorites will feel right at home here. Tap the heart on an item to save it."
                      : filter === "history"
                        ? "Open an item to start your browsing history."
                        : products.length
                          ? "No items match your search or category."
                          : "There are no pantry items in the catalog yet."}
                  </p>
                  <button
                    className="text-link"
                    style={{ margin: "auto" }}
                    onClick={() => {
                      setQuery("");
                      setCategory("All");
                      setFilter("all");
                    }}
                  >
                    Browse all items
                    <ArrowRight />
                  </button>
                </div>
              )}
              <div className="notice">
                <span className="brand-mark">
                  <Leaf />
                </span>
                <div>
                  <strong>A little inspiration for your next meal?</strong>
                  <p>Explore simple meal ideas from cupboard ingredients.</p>
                </div>
                <button className="text-link" onClick={() => go("chat")}>
                  See meal ideas
                  <ArrowRight />
                </button>
              </div>
              <p className="subtle" style={{ lineHeight: 1.7, marginTop: 18 }}>
                {isDemo
                  ? "Preview only. Inventory and nutrition shown here are illustrative."
                  : "Availability reflects the last recorded update and can change before your visit."}
              </p>
            </>
          )}
          {page === "chat" && (
            <section aria-labelledby="ideas-title">
              <div className="panel meal-intro">
                <span className="brand-mark">
                  <Leaf aria-hidden="true" />
                </span>
                <div>
                  <h2 id="ideas-title">FoodGenie meal ideas</h2>
                  <p>
                    Curated recipes matched to cupboard ingredients. Ideas
                    marked as samples use demonstration stock.
                  </p>
                </div>
              </div>
              {ideas.length ? (
                <div className="meal-grid">
                  {ideas.map((idea) => (
                    <article className="panel meal-card" key={idea.title}>
                      {idea.sample && (
                        <span className="status unknown">
                          Sample ingredients
                        </span>
                      )}
                      <h3>{idea.title}</h3>
                      <p>{idea.steps}</p>
                      <ul aria-label="Ingredients">
                        {idea.items.map(
                          (item) =>
                            item && (
                              <li key={item.id}>
                                <button
                                  className="chip"
                                  onClick={() => open(item)}
                                >
                                  {item.name}
                                </button>
                              </li>
                            ),
                        )}
                      </ul>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty">
                  <ShoppingBasket aria-hidden="true" />
                  <p>No meal ideas match the current cupboard selection.</p>
                  <button className="text-link" onClick={() => go("browse")}>
                    Explore inventory <ArrowRight />
                  </button>
                </div>
              )}
            </section>
          )}
          {page === "updates" && (
            <section className="panel updates-empty">
              <span className="brand-mark">
                <Bell aria-hidden="true" />
              </span>
              <h2>No announcements yet</h2>
              <p>Explore pantry items and see their recorded stock.</p>
              <button className="primary" onClick={() => go("browse")}>
                Browse the cupboard <ArrowRight size={16} />
              </button>
            </section>
          )}
          {page === "profile" && (
            <div className="panel">
              <span className="avatar">SC</span>
              <h2>{isDemo ? "Welcome, guest." : "Staff session"}</h2>
              <p>
                {isDemo
                  ? "Explore at your own pace. Your saved favorites stay on this device."
                  : "Your staff token is kept only in memory and is cleared when you leave this session."}
              </p>
              {!isDemo && (
                <>
                  <div className="profile-actions">
                    <button
                      className="secondary"
                      disabled={loading}
                      onClick={() => refreshCatalog().catch(() => {})}
                    >
                      {loading ? "Refreshing…" : "Refresh inventory"}
                    </button>
                    <button
                      className="secondary"
                      disabled={checking}
                      onClick={async () => {
                        setChecking(true);
                        setHealth("");
                        try {
                          await checkBackendHealth();
                          setHealth("Backend health check succeeded.");
                        } catch (e) {
                          setHealth((e as Error).message);
                        } finally {
                          setChecking(false);
                        }
                      }}
                    >
                      {checking ? "Checking…" : "Check connection"}
                    </button>
                  </div>
                  {error && (
                    <p className="error" role="alert">
                      {error}
                    </p>
                  )}
                  {health && <p role="status">{health}</p>}
                </>
              )}
              <div className="profile-actions">
                <button className="secondary" onClick={() => go("scan")}>
                  <Camera size={16} /> Staff photo workflow
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    setFavorites([]);
                    setHistory([]);
                    setToast("Saved favorites and history cleared");
                  }}
                >
                  Clear saved browsing
                </button>
                <button
                  className="primary"
                  onClick={() => {
                    setToken("");
                    setStaffAuthAttempt(null);
                    setStaffChecksPassed(false);
                    setHealth("");
                    setEntered(false);
                    setProducts(isDemo ? demoProducts : []);
                    setPage("home");
                    setDetail(null);
                  }}
                >
                  <LogOut size={16} />
                  {isDemo ? "View welcome screen" : "Sign out"}
                </button>
              </div>
            </div>
          )}
          <StaffPhotos
            key={token}
            token={token}
            visible={page === "scan"}
            demo={isDemo}
          />
        </main>
      </div>
      <nav className="bottom-nav" aria-label="Mobile navigation">
        {nav.map((n) => (
          <button
            key={n.id}
            className={page === n.id ? "active" : ""}
            onClick={() => go(n.id)}
            aria-current={page === n.id ? "page" : undefined}
          >
            <n.icon />
            {n.label}
          </button>
        ))}
      </nav>
      <dialog
        ref={dialog}
        onCancel={() => setDetail(null)}
        onClick={(e) => {
          if (e.target === dialog.current) setDetail(null);
        }}
        onClose={() => setDetail(null)}
        aria-labelledby="detail-title"
      >
        {detail && (
          <>
            <img
              onError={imageFallback}
              className="detail-img"
              src={productImage(detail)}
              alt=""
            />
            <button
              className="close"
              onClick={() => setDetail(null)}
              aria-label="Close item details"
            >
              <X size={18} />
            </button>
            <div className="detail-body">
              <span className="eyebrow">
                {categoryLabel(detail.category)} ·{" "}
                {detail.sample || isDemo
                  ? "Sample inventory"
                  : "Student Cupboard"}
              </span>
              <h2 id="detail-title">{detail.name}</h2>
              {detail.sample ? (
                <span className="status unknown">
                  Sample quantity · {detail.quantity} units
                </span>
              ) : (
                <>
                  <span
                    className={`status ${status(detail).current ? "" : "unknown"}`}
                  >
                    {status(detail).label}
                  </span>
                  {!isDemo && (
                    <p className="subtle">
                      Recorded stock: {detail.quantity}
                      {detail.inventoryUpdatedAt &&
                        ` · Record updated ${new Date(detail.inventoryUpdatedAt).toLocaleString()}`}
                    </p>
                  )}
                  <p className="subtle">
                    {detail.updatedAt
                      ? `Last shelf update: ${new Date(detail.updatedAt).toLocaleString()}`
                      : "No shelf update recorded"}
                  </p>
                </>
              )}
              {!detail.sample && (
                <p style={{ fontSize: 13, lineHeight: 1.7, color: "#747c6d" }}>
                  {detail.description}
                </p>
              )}
              <h3 style={{ fontSize: 14, marginTop: 24 }}>Nutrition facts</h3>
              {detail.nutrition ? (
                <>
                  <p className="subtle">
                    Per {detail.serving}
                    {isDemo || detail.sample ? " · illustrative values" : ""}
                  </p>
                  <div className="nutrition">
                    {[
                      ["Calories", nutrient(detail.nutrition.calories)],
                      ["Protein", nutrient(detail.nutrition.protein, "g")],
                      ["Carbs", nutrient(detail.nutrition.carbs, "g")],
                      ["Fat", nutrient(detail.nutrition.fat, "g")],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <strong>{v}</strong>
                        <small>{k}</small>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="subtle">
                  Nutrition information has not been recorded.
                </p>
              )}
              <button
                className="primary"
                style={{ width: "100%" }}
                onClick={() => favorite(detail.id)}
              >
                <Heart size={16} />
                {favorites.includes(detail.id)
                  ? "Saved to favorites"
                  : "Save to favorites"}
              </button>
              <p className="subtle" style={{ lineHeight: 1.6 }}>
                {isDemo || detail.sample
                  ? "Sample data for demonstration only."
                  : "Availability can change before your visit. Check packaging for current nutrition and allergens."}
              </p>
            </div>
          </>
        )}
      </dialog>
      {toast && (
        <div role="status" id="toast" style={{ display: "block" }}>
          {toast}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("app")!).render(<App />);
