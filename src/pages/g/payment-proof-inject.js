const STYLE_ID = 'public-payment-proof-inject-style';
const MAX_IMAGES = 3;
const MAX_DIM = 1100;
const JPEG_QUALITY = 0.7;
const MAX_DATA_URL_LENGTH = 790000;
const DELETABLE_STATUSES = new Set(['pending', 'rejected']);

const proofStore = {
  proofs: [],
  locked: false,
  askOpen: true,
  loaded: false,
  loading: null,
  busy: false,
  error: '',
  modal: null,
  previousFocus: null,
  uploadDraft: null,
};

function slugFromPath() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() === 'g') return parts[1] || '';
  return parts[0] || '';
}

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .public-payment-proof-card{
      position:relative;display:grid;grid-template-columns:44px minmax(0,1fr) auto;align-items:center;gap:14px;
      width:100%;min-height:64px;margin-top:14px;padding:10px 16px;border:1px solid color-mix(in srgb,var(--accent) 34%,transparent);
      border-radius:18px;background:linear-gradient(180deg,color-mix(in srgb,var(--accent) 17%,transparent),color-mix(in srgb,var(--accent) 10%,transparent));
      box-shadow:inset 0 1px 0 color-mix(in srgb,#fff 52%,transparent),0 12px 26px -18px color-mix(in srgb,var(--accent) 58%,transparent);
      color:var(--ink);font:inherit;text-align:left;cursor:pointer;appearance:none;
      transition:transform .15s ease,box-shadow .15s ease,background .15s ease,border-color .15s ease;
    }
    .public-payment-proof-card:hover{transform:translateY(-1px);border-color:color-mix(in srgb,var(--accent) 50%,transparent)}
    .public-payment-proof-card:active{transform:translateY(0) scale(.995)}
    .public-payment-proof-card:focus-visible,.public-payment-proof-button:focus-visible,.public-payment-proof-close:focus-visible,.public-payment-proof-thumb:focus-visible{outline:3px solid color-mix(in srgb,var(--accent) 62%,transparent);outline-offset:2px}
    .public-payment-proof-card.is-confirmed{border-color:color-mix(in srgb,var(--success-state, #1f8a4c) 36%,transparent);background:linear-gradient(180deg,color-mix(in srgb,var(--success-state, #1f8a4c) 18%,transparent),color-mix(in srgb,var(--success-state, #1f8a4c) 11%,transparent))}
    .public-payment-proof-card.is-pending,.public-payment-proof-card.is-rejected{border-color:color-mix(in srgb,var(--line) 78%,transparent);background:color-mix(in srgb,var(--soft) 14%,transparent)}
    .public-payment-proof-icon{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:12px;background:color-mix(in srgb,var(--accent) 30%,transparent);color:color-mix(in srgb,var(--accent) 78%,var(--ink));font-size:11px;font-weight:700;letter-spacing:.04em}
    .public-payment-proof-card.is-confirmed .public-payment-proof-icon{background:color-mix(in srgb,var(--success-state, #1f8a4c) 30%,transparent);color:color-mix(in srgb,var(--success-state, #1f8a4c) 82%,var(--ink))}
    .public-payment-proof-card.is-pending .public-payment-proof-icon,.public-payment-proof-card.is-rejected .public-payment-proof-icon{background:color-mix(in srgb,var(--field) 55%,transparent);color:var(--muted)}
    .public-payment-proof-copy{min-width:0}.public-payment-proof-label{display:block;font-size:15px;font-weight:600}.public-payment-proof-note{display:block;margin-top:2px;color:var(--muted);font-size:12px;font-weight:400;line-height:1.4}
    .public-payment-proof-action{color:color-mix(in srgb,var(--accent) 82%,var(--ink));font-size:11px;font-weight:600;line-height:1;letter-spacing:.12em;text-transform:uppercase;white-space:nowrap}
    .public-payment-proof-card.is-confirmed .public-payment-proof-action{color:color-mix(in srgb,var(--success-state, #1f8a4c) 84%,var(--ink))}
    .public-payment-proof-input{display:none}
    .public-payment-proof-overlay{position:fixed;inset:0;z-index:1200;display:grid;place-items:center;padding:20px;background:rgba(8,13,25,.64);backdrop-filter:blur(10px)}
    .public-payment-proof-sheet{width:min(680px,100%);max-height:min(780px,calc(100dvh - 40px));display:flex;flex-direction:column;overflow:hidden;border:1px solid color-mix(in srgb,var(--line) 78%,transparent);border-radius:24px;background:var(--panel);box-shadow:0 30px 90px rgba(0,0,0,.32);color:var(--ink)}
    .public-payment-proof-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 20px;border-bottom:1px solid var(--line)}
    .public-payment-proof-head p{margin:0 0 3px;color:var(--muted);font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase}.public-payment-proof-head strong{font-size:19px;font-weight:600}
    .public-payment-proof-close{display:grid;place-items:center;width:40px;height:40px;border:1px solid var(--line);border-radius:12px;background:var(--field);color:var(--ink);font:inherit;font-size:22px;cursor:pointer}
    .public-payment-proof-body{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;padding:18px 20px;overflow:auto}.public-payment-proof-empty{grid-column:1/-1;margin:18px 0;text-align:center;color:var(--muted)}
    .public-payment-proof-entry{display:flex;min-width:0;flex-direction:column;gap:12px;padding:12px;border:1px solid var(--line);border-radius:18px;background:color-mix(in srgb,var(--field) 52%,transparent)}
    .public-payment-proof-thumb{width:100%;height:170px;padding:0;overflow:hidden;border:0;border-radius:13px;background:var(--soft);cursor:zoom-in}.public-payment-proof-thumb img{width:100%;height:100%;display:block;object-fit:cover}
    .public-payment-proof-meta{min-width:0}.public-payment-proof-meta-head{display:flex;align-items:center;justify-content:space-between;gap:8px}.public-payment-proof-meta strong{display:block}
    .public-payment-proof-times{display:grid;gap:9px;margin:10px 0 0}.public-payment-proof-times div{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}.public-payment-proof-times dt,.public-payment-proof-times dd{margin:0}.public-payment-proof-times dt{color:var(--muted);font-size:9px;font-weight:900;letter-spacing:.12em;text-transform:uppercase}.public-payment-proof-times dd{color:var(--ink);font-size:12px;font-weight:700;line-height:1.35;text-align:right}.public-payment-proof-times small{color:var(--muted);font-size:10px;font-weight:650}
    .public-payment-proof-status{display:inline-flex;align-items:center;min-height:24px;padding:3px 9px;border:0;border-radius:8px;background:color-mix(in srgb,var(--ink) 5.5%,transparent);color:var(--muted);font-size:11.5px;font-weight:600;letter-spacing:-.005em;text-transform:none}
    .public-payment-proof-status.is-confirmed{background:color-mix(in srgb,var(--success-state, #16a34a) 12%,transparent);color:var(--success-state, #16a34a)}.public-payment-proof-status.is-pending{background:color-mix(in srgb,#d97706 13%,transparent);color:#d97706}.public-payment-proof-status.is-rejected{background:rgba(220,38,38,.11);color:#dc2626}
    .public-payment-proof-button{min-height:40px;padding:0 14px;border:1px solid var(--line);border-radius:12px;background:var(--field);color:var(--ink);font:inherit;font-size:12px;font-weight:600;cursor:pointer}.public-payment-proof-entry>.public-payment-proof-button{width:100%;margin-top:auto}.public-payment-proof-button.is-danger{border-color:rgba(190,58,68,.25);color:#b32939}.public-payment-proof-button.is-primary{border-color:transparent;background:var(--ink);color:var(--panel)}.public-payment-proof-button:disabled{opacity:.55;cursor:wait}
    .public-payment-proof-actions{display:flex;justify-content:flex-end;gap:10px;padding:0 20px 20px}.public-payment-proof-error{margin:0 20px 16px;color:#b32939;font-size:12px;font-weight:700}
    .public-payment-proof-upload-form{display:grid;gap:18px;padding:18px 20px;overflow:auto}.public-payment-proof-upload-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.public-payment-proof-upload-thumb{width:100%;height:170px;padding:0;overflow:hidden;border:1px solid var(--line);border-radius:16px;background:var(--soft);cursor:zoom-in}.public-payment-proof-upload-thumb img{width:100%;height:100%;display:block;object-fit:cover}.public-payment-proof-upload-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
    .public-payment-proof-upload-fields label{display:grid;gap:8px;min-width:0;color:var(--muted);font-size:10px;font-weight:750;letter-spacing:.09em;text-transform:uppercase}
    .public-payment-proof-date-control{position:relative;display:flex;align-items:center;min-width:0}
    .public-payment-proof-date-control input{width:100%;min-width:0;height:48px;padding:0 42px 0 14px;border:1px solid var(--line);border-radius:14px;outline:none;background:var(--field);color:var(--ink);font:inherit;font-size:15px;font-weight:650;font-variant-numeric:tabular-nums;color-scheme:light dark;box-sizing:border-box;appearance:none;-webkit-appearance:none}
    .public-payment-proof-date-control input:focus-visible{border-color:color-mix(in srgb,var(--ink) 35%,var(--line));box-shadow:0 0 0 3px color-mix(in srgb,var(--ink) 7%,transparent)}
    .public-payment-proof-date-control input::-webkit-calendar-picker-indicator{position:absolute;right:13px;width:14px;height:14px;margin:0;opacity:0;cursor:pointer}
    .public-payment-proof-date-chevron{position:absolute;right:14px;display:grid;place-items:center;width:16px;height:16px;color:var(--muted);pointer-events:none}
    .public-payment-proof-date-chevron svg{display:block;width:14px;height:14px}
    .public-payment-proof-time-entry{display:grid;gap:5px;min-width:0}
    .public-payment-proof-time-controls{position:relative;display:flex;align-items:center;min-width:0}
    .public-payment-proof-time-text{width:100%;min-width:0;height:48px;padding:0 48px 0 14px;border:1px solid var(--line);border-radius:14px;outline:none;background:var(--field);color:var(--ink);font:inherit;font-size:15px;font-weight:650;font-variant-numeric:tabular-nums;letter-spacing:.02em;box-sizing:border-box}
    .public-payment-proof-time-text:focus-visible{border-color:color-mix(in srgb,var(--ink) 35%,var(--line));box-shadow:0 0 0 3px color-mix(in srgb,var(--ink) 7%,transparent)}
    .public-payment-proof-time-text[aria-invalid="true"]{border-color:color-mix(in srgb,var(--danger,#c93b42) 65%,var(--line))}
    .public-payment-proof-native-time{position:absolute;right:7px;top:50%;display:grid;place-items:center;width:34px;height:34px;transform:translateY(-50%);border-radius:10px;color:var(--muted);cursor:pointer}
    .public-payment-proof-native-time svg{display:block;width:17px;height:17px;pointer-events:none}
    .public-payment-proof-native-time input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;color-scheme:light dark}
    .public-payment-proof-native-time:focus-within{outline:2px solid color-mix(in srgb,var(--ink) 24%,transparent);outline-offset:1px}
    .public-payment-proof-time-error{display:block;margin:0;color:var(--danger,#c93b42);font-size:10px;font-weight:700;letter-spacing:0;text-transform:none}
    .public-payment-proof-time-error[hidden]{display:none}
    .public-payment-proof-ocr-status{display:flex;align-items:center;gap:10px;margin:0;padding:2px 0;border:0;background:transparent;color:var(--muted);font-size:12px;line-height:1.45}
    .public-payment-proof-ocr-indicator{display:inline-block;flex:0 0 15px;width:15px;height:15px;margin:0;border:1.8px solid currentColor;border-radius:50%;box-sizing:border-box}
    .public-payment-proof-ocr-status.is-scanning{color:var(--muted)}
    .public-payment-proof-ocr-status.is-scanning .public-payment-proof-ocr-indicator{border-right-color:transparent;animation:public-proof-ocr-spin .85s linear infinite}
    .public-payment-proof-button .public-payment-proof-ocr-indicator{flex:0 0 14px;width:14px;height:14px;margin:0;border-width:1.8px;border-right-color:transparent;animation:public-proof-ocr-spin .85s linear infinite}
    .public-payment-proof-ocr-status.is-detected{color:var(--success-state,#1f8a4c)}
    .public-payment-proof-ocr-status.is-detected .public-payment-proof-ocr-indicator{position:relative;border:0}
    .public-payment-proof-ocr-status.is-detected .public-payment-proof-ocr-indicator::after{content:'✓';position:absolute;inset:-2px 0 0;font-size:15px;font-weight:800}
    .public-payment-proof-ocr-status.is-manual{color:var(--muted)}
    .public-payment-proof-ocr-status.is-fallback{color:#916522}
    .public-payment-proof-ocr-copy{display:grid;gap:2px;min-width:0}
    .public-payment-proof-ocr-copy strong{font-size:12px;font-weight:700;color:var(--ink)}
    .public-payment-proof-ocr-copy small{color:var(--muted);font-size:11px}
    .public-payment-proof-ocr-status.is-scanning .public-payment-proof-ocr-copy strong{color:var(--ink)}
    .public-payment-proof-button.is-primary:disabled{background:color-mix(in srgb,var(--ink) 7%,var(--panel));border-color:transparent;color:var(--muted);opacity:1;cursor:wait}
    .public-payment-proof-button.is-primary:disabled .public-payment-proof-ocr-indicator{color:var(--muted)}
    .public-payment-proof-actions .public-payment-proof-button.is-primary{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-width:188px;padding-inline:18px;white-space:nowrap;line-height:1}
    .public-payment-proof-actions .public-payment-proof-button.is-primary:disabled{background:var(--soft);border:1px solid var(--line);color:var(--muted);opacity:1;cursor:wait}
    .public-payment-proof-actions .public-payment-proof-button .public-payment-proof-ocr-indicator{display:block;flex:0 0 14px;width:14px;height:14px;margin:0}
    .public-payment-proof-actions .public-payment-proof-button.is-primary:disabled .public-payment-proof-ocr-indicator{color:var(--muted)}
    @keyframes public-proof-ocr-spin{to{transform:rotate(360deg)}}
    @media(prefers-reduced-motion:reduce){.public-payment-proof-ocr-status.is-scanning .public-payment-proof-ocr-indicator,.public-payment-proof-button .public-payment-proof-ocr-indicator{animation:none;border-right-color:currentColor;border-top-color:transparent}}
    @media(max-width:560px){.public-payment-proof-upload-fields{gap:10px}.public-payment-proof-date-control input{height:46px;padding-left:11px;padding-right:34px;font-size:13px}.public-payment-proof-date-chevron{right:10px}.public-payment-proof-time-text{height:46px;padding-left:11px;font-size:13px}.public-payment-proof-native-time{right:5px;width:32px;height:32px}}
    .public-payment-proof-timezone{margin:0;color:var(--muted);font-size:11px;line-height:1.45}
    .public-payment-proof-lightbox{position:absolute;inset:0;z-index:2;display:grid;grid-template-rows:auto minmax(0,1fr);padding:18px;background:rgba(4,7,14,.94)}.public-payment-proof-lightbox-head{display:flex;justify-content:flex-end;padding-bottom:12px}.public-payment-proof-lightbox-image{width:100%;height:100%;min-height:0;object-fit:contain}
    .public-payment-proof-confirm{position:absolute;inset:0;z-index:3;display:grid;place-items:center;padding:20px;background:rgba(4,7,14,.7)}.public-payment-proof-confirm-card{width:min(430px,100%);padding:22px;border-radius:20px;background:var(--panel);color:var(--ink);box-shadow:0 24px 70px rgba(0,0,0,.35)}.public-payment-proof-confirm-card h2{margin:0 0 10px;font-size:20px}.public-payment-proof-confirm-card p{margin:0;color:var(--muted);line-height:1.55}.public-payment-proof-confirm-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:22px}
    @media(max-width:1023px){.public-payment-proof-card{grid-template-columns:44px minmax(0,1fr) auto;gap:14px;min-height:64px;padding:10px 16px;box-sizing:border-box}.public-payment-proof-icon{width:36px;height:36px;border-radius:12px;font-size:11px}.public-payment-proof-label{font-size:15px}.public-payment-proof-action{font-size:11px;letter-spacing:.16em}}
    @media(max-width:600px){.public-payment-proof-overlay{place-items:end center;padding:0}.public-payment-proof-sheet{max-height:88dvh;border-radius:24px 24px 0 0}.public-payment-proof-body,.public-payment-proof-upload-grid{grid-template-columns:minmax(0,1fr)}.public-payment-proof-thumb,.public-payment-proof-upload-thumb{height:210px}.public-payment-proof-upload-fields{grid-template-columns:minmax(0,1fr)}.public-payment-proof-actions{display:grid;grid-template-columns:1fr}.public-payment-proof-actions .public-payment-proof-button{width:100%}}
    /* Soft monochrome surface matching the Invoice and delivery rows. */
    .public-payment-proof-card{
      border-color:transparent;background:#f0f4f9;box-shadow:none;
    }
    .public-payment-proof-card:hover{
      border-color:transparent;background:#e8eef5;box-shadow:none;
    }
    .public-payment-proof-card.is-confirmed{
      border-color:transparent;background:#f0f4f9;box-shadow:none;
    }
    .public-payment-proof-card.is-confirmed:hover{
      border-color:transparent;background:#e8eef5;box-shadow:none;
    }
    .public-payment-proof-icon,.public-payment-proof-card.is-confirmed .public-payment-proof-icon{
      background:#e2e9f2;color:#303846;box-shadow:none;
    }
    .public-payment-proof-action,.public-payment-proof-card.is-confirmed .public-payment-proof-action{color:#596579}
    .public-payment-proof-card:focus-visible,.public-payment-proof-button:focus-visible,.public-payment-proof-close:focus-visible,.public-payment-proof-thumb:focus-visible{
      outline:2px solid rgba(48,56,70,.55);outline-offset:2px;
    }
    .public-payment-proof-wrap{display:grid;grid-template-columns:minmax(0,1fr);align-items:stretch;gap:8px;margin-top:14px;width:100%;min-width:0}
    .public-payment-proof-card{display:grid;grid-column:1;grid-row:1;margin-top:0;min-width:0;width:100%;box-sizing:border-box}
    .public-payment-proof-history{grid-column:1;justify-self:end;min-width:64px;min-height:36px;padding:0 14px;border:1px solid transparent;border-radius:18px;background:#f0f4f9;color:#596579;font:inherit;font-size:10px;font-weight:900;letter-spacing:.14em;cursor:pointer}
    .public-payment-proof-history[hidden]{display:none}
    .public-payment-proof-history:disabled{opacity:.6;cursor:wait}
    /* Payment Details — calm, centered, receipt-first presentation. */
    .public-payment-proof-head.is-upload{
      position:relative;display:grid;grid-template-columns:1fr;justify-items:center;
      padding:28px 64px 14px;border:0;text-align:center;
    }
    .public-payment-proof-head.is-upload > div{display:grid;justify-items:center;gap:7px}
    .public-payment-proof-head.is-upload strong{font-size:22px;font-weight:600;letter-spacing:-.035em;line-height:1.2}
    .public-payment-proof-head.is-upload .public-payment-proof-subtitle{
      margin:0;color:var(--muted);font-size:12px;font-weight:400;letter-spacing:0;line-height:1.45;text-transform:none;
    }
    .public-payment-proof-close{
      position:static;display:grid;place-items:center;flex:0 0 32px;
      width:32px;height:32px;min-height:32px;padding:0;
      border:0;border-radius:0;background:transparent;color:var(--muted);
      font:inherit;font-size:23px;font-weight:400;line-height:1;box-shadow:none;
      transition:color .16s ease;
    }
    .public-payment-proof-close:hover{border:0;background:transparent;color:var(--ink)}
    .public-payment-proof-close:focus-visible{outline:2px solid color-mix(in srgb,var(--ink) 36%,transparent);outline-offset:3px}
    .public-payment-proof-head.is-upload .public-payment-proof-close{
      position:absolute;top:16px;left:16px;right:auto;
    }
    .public-payment-proof-head:not(.is-upload){
      justify-content:flex-start;gap:14px;padding:18px 24px 12px;border-bottom:0;
    }
    .public-payment-proof-head:not(.is-upload) > div{display:grid;gap:4px}
    .public-payment-proof-head:not(.is-upload) p{margin:0;font-size:10px;letter-spacing:.14em}
    .public-payment-proof-head:not(.is-upload) strong{font-size:21px;font-weight:600;letter-spacing:-.025em}
    .public-payment-proof-upload-form{gap:16px;padding:10px 24px 0}
    .public-payment-proof-upload-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    .public-payment-proof-upload-grid.is-single{grid-template-columns:minmax(0,420px);justify-content:center}
    .public-payment-proof-upload-thumb{
      position:relative;display:grid;place-items:center;width:100%;height:220px;min-height:180px;max-height:300px;
      padding:10px;border:0;border-radius:18px;background:#f5f6f8;
    }
    .public-payment-proof-upload-thumb img{width:100%;height:100%;object-fit:contain}
    .public-payment-proof-zoom-hint{
      position:absolute;right:10px;bottom:10px;padding:6px 10px;border-radius:999px;
      background:rgba(255,255,255,.88);color:#454b55;font-size:10px;font-weight:600;
      letter-spacing:.01em;line-height:1;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.06);
    }
    .public-payment-proof-field-group{
      gap:0;overflow:hidden;border:0;border-radius:17px;background:color-mix(in srgb,var(--field) 76%,var(--panel));
    }
    .public-payment-proof-field-group > label{
      min-width:0;gap:7px;padding:13px 16px;color:var(--muted);
      font-size:11px;font-weight:600;letter-spacing:.01em;text-transform:none;
    }
    .public-payment-proof-field-group > label + label{
      border-left:1px solid color-mix(in srgb,var(--line) 72%,transparent);
    }
    .public-payment-proof-date-control input,.public-payment-proof-time-text{
      height:28px;padding:0;border:0;border-radius:0;background:transparent;
      color:var(--ink);font-size:15px;font-weight:600;box-shadow:none;
    }
    .public-payment-proof-date-control input:focus-visible,.public-payment-proof-time-text:focus-visible{
      border:0;outline:2px solid color-mix(in srgb,var(--ink) 24%,transparent);outline-offset:3px;box-shadow:none;
    }
    .public-payment-proof-time-text{padding-right:38px}
    .public-payment-proof-date-control input::-webkit-calendar-picker-indicator{right:0}
    .public-payment-proof-date-chevron{right:2px}
    .public-payment-proof-time-controls{min-height:28px}
    .public-payment-proof-native-time{right:0;width:28px;height:28px}
    .public-payment-proof-ocr-status{
      gap:10px;padding:12px 14px;border-radius:14px;
      background:color-mix(in srgb,var(--field) 76%,var(--panel));font-size:12px;
    }
    .public-payment-proof-ocr-copy strong{font-size:12px;font-weight:650}
    .public-payment-proof-ocr-copy small{font-size:11px;line-height:1.4}
    .public-payment-proof-actions{
      align-items:center;gap:10px;padding:14px 24px 22px;
    }
    .public-payment-proof-actions .public-payment-proof-button{
      min-height:44px;border-radius:999px;font-size:12px;font-weight:600;
    }
    .public-payment-proof-actions .public-payment-proof-button:not(.is-primary){
      min-width:96px;padding-inline:18px;border:0;background:transparent;color:var(--muted);
    }
    .public-payment-proof-actions .public-payment-proof-button:not(.is-primary):hover{
      background:color-mix(in srgb,var(--field) 80%,transparent);color:var(--ink);
    }
    .public-payment-proof-actions .public-payment-proof-button.is-primary{
      min-width:172px;padding-inline:24px;border:0;background:var(--ink);color:var(--panel);
    }
    .public-payment-proof-actions .public-payment-proof-button.is-primary:disabled{
      background:color-mix(in srgb,var(--ink) 8%,var(--panel));color:var(--muted);cursor:not-allowed;
    }
    /* Proof history mirrors the receipt-first upload surface. */
    .public-payment-proof-body{
      grid-template-columns:minmax(0,1fr);align-content:start;
      gap:12px;padding:12px 24px 24px;
    }
    .public-payment-proof-entry{
      display:grid;grid-template-columns:minmax(0,1fr);gap:12px;
      width:min(100%,580px);justify-self:center;box-sizing:border-box;
      padding:14px;border:0;border-radius:18px;background:#f5f5f4;
    }
    .public-payment-proof-thumb{
      display:grid;place-items:center;height:240px;padding:8px;
      border:0;border-radius:14px;background:#e9e9e8;box-sizing:border-box;
    }
    .public-payment-proof-thumb img{object-fit:contain}
    .public-payment-proof-meta-head{align-items:center}
    .public-payment-proof-meta strong{font-size:14px;font-weight:600;letter-spacing:-.01em}
    .public-payment-proof-times{gap:10px;margin-top:12px}
    .public-payment-proof-times dt{font-size:10px;font-weight:600;letter-spacing:.1em}
    .public-payment-proof-times dd{font-size:13px;font-weight:600}
    @media(prefers-color-scheme:dark){
      .public-payment-proof-overlay{background:rgba(8,9,12,.72)}
      .public-payment-proof-sheet{background:#1b1d22;border-color:rgba(255,255,255,.08)}
      .public-payment-proof-head{border-bottom-color:rgba(255,255,255,.08)}
      .public-payment-proof-confirm{background:rgba(8,9,12,.74)}
      .public-payment-proof-confirm-card{background:#1b1d22;border:1px solid rgba(255,255,255,.08)}
      .public-payment-proof-lightbox{background:rgba(12,13,17,.96)}
      .public-payment-proof-entry{background:#222329;border-color:rgba(255,255,255,.08)}
      .public-payment-proof-thumb{background:#33343a}
      .public-payment-proof-button{background:#24262d;border-color:rgba(255,255,255,.1);color:#f4f4f5}
      .public-payment-proof-button.is-primary{background:#f4f4f5;border-color:transparent;color:#111216}
      .public-payment-proof-button.is-danger{border-color:rgba(248,113,113,.3);color:#f87171}
    }
    @media(max-width:600px){
      .public-payment-proof-body{padding:10px 18px 20px}
      .public-payment-proof-entry{padding:12px}
      .public-payment-proof-thumb{height:220px}
    }
    @media(prefers-color-scheme:dark){
      .public-payment-proof-upload-thumb{background:#202228}
      .public-payment-proof-field-group,.public-payment-proof-ocr-status{background:#202228}
      .public-payment-proof-field-group > label + label{border-left-color:rgba(255,255,255,.09)}
      .public-payment-proof-close{background:transparent;color:#b8bac2}
      .public-payment-proof-close:hover{background:transparent;color:#fff}
    }
    @media(max-width:600px){
      .public-payment-proof-head.is-upload{padding:25px 58px 12px}
      .public-payment-proof-head.is-upload strong{font-size:20px}
      .public-payment-proof-upload-form{gap:14px;padding:8px 18px 0}
      .public-payment-proof-upload-grid.is-single{grid-template-columns:minmax(0,1fr)}
      .public-payment-proof-upload-thumb{height:190px;max-height:240px}
      .public-payment-proof-field-group{grid-template-columns:repeat(2,minmax(0,1fr))}
      .public-payment-proof-field-group > label{padding:11px 12px;font-size:10px}
      .public-payment-proof-field-group > label + label{border-left:1px solid color-mix(in srgb,var(--line) 72%,transparent)}
      .public-payment-proof-date-control input,.public-payment-proof-time-text{font-size:14px}
      .public-payment-proof-actions{
        grid-template-columns:minmax(0,.85fr) minmax(0,1.4fr);gap:8px;
        padding:12px 18px calc(16px + env(safe-area-inset-bottom));
      }
      .public-payment-proof-actions .public-payment-proof-button{width:100%;min-width:0;padding-inline:12px}
      .public-payment-proof-actions .public-payment-proof-button.is-primary{min-width:0;padding-inline:14px}
    }
    @media(prefers-color-scheme:dark){
      .public-payment-proof-history{background:#202228;color:#a1a1aa}
      .public-payment-proof-card,.public-payment-proof-card.is-confirmed,.public-payment-proof-card.is-pending,.public-payment-proof-card.is-rejected{
        border-color:transparent;background:#202228;box-shadow:none;
      }
      .public-payment-proof-card:hover,.public-payment-proof-card.is-confirmed:hover{
        border-color:transparent;background:#282a31;box-shadow:none;
      }
      .public-payment-proof-icon,.public-payment-proof-card.is-confirmed .public-payment-proof-icon,
      .public-payment-proof-card.is-pending .public-payment-proof-icon,.public-payment-proof-card.is-rejected .public-payment-proof-icon{
        background:#292b32;color:#f4f4f5;
      }
      .public-payment-proof-action,.public-payment-proof-card.is-confirmed .public-payment-proof-action{color:#a1a1aa}
      .public-payment-proof-card:focus-visible,.public-payment-proof-button:focus-visible,.public-payment-proof-close:focus-visible,.public-payment-proof-thumb:focus-visible{
        outline:2px solid rgba(255,255,255,.52);outline-offset:2px;
      }
    }
  `;
  document.head.appendChild(style);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    img.src = url;
  });
}

async function readProofFile(file) {
  if (!file || !/^image\//i.test(file.type || '')) throw new Error('Please choose an image.');
  const { img, url } = await loadImage(file);
  try {
    const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    let quality = JPEG_QUALITY;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > MAX_DATA_URL_LENGTH && quality > 0.4) {
      quality -= 0.15;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrl.length > MAX_DATA_URL_LENGTH) throw new Error('That image is too large — try a smaller screenshot.');
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function imageUrl(proof) {
  return `/api/public-payment-proof-image?slug=${encodeURIComponent(slugFromPath())}&id=${encodeURIComponent(proof.id)}`;
}

function statusLabel(status = '') {
  const clean = String(status || '').toLowerCase();
  if (clean === 'pending') return 'Pending';
  if (clean === 'confirmed') return 'Confirmed';
  if (clean === 'rejected') return 'Rejected';
  if (clean === 'partial') return 'Partial';
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Processed';
}

function uploadedLabel(value = '') {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const datePart = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric'
  }).format(date);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', hour12: false
  }).format(date);
  return `${datePart} · ${timePart}`;
}

function paymentLabel(dateValue = '', timeValue = '') {
  const date = String(dateValue || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const dateLabel = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric'
  }).format(new Date(`${date}T12:00:00`));
  const time = /^(\d{2}):(\d{2})/.exec(String(timeValue || ''));
  return time ? `${dateLabel} · ${time[1]}:${time[2]}` : dateLabel;
}

const MONTH_NAME_MAP = {
  jan: '01', januari: '01', january: '01',
  feb: '02', februari: '02', february: '02',
  mar: '03', maret: '03', march: '03',
  apr: '04', april: '04',
  mei: '05', may: '05',
  jun: '06', juni: '06', june: '06',
  jul: '07', juli: '07', july: '07',
  agu: '08', ags: '08', agustus: '08', aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  okt: '10', oktober: '10', oct: '10', october: '10',
  nov: '11', november: '11',
  des: '12', desember: '12', dec: '12', december: '12',
};

function extractReceiptDateTime(rawText = '') {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return { date: '', time: '' };

  let date = '';
  let time = '';

  // 1. Named month format: e.g. "18 Nov 2026", "18 November 2026"
  const namedMatch = text.match(/\b(0?[1-9]|[12]\d|3[01])[\s\-./]+([A-Za-z]{3,10})[\s\-./]+(20\d{2})\b/);
  if (namedMatch) {
    const day = String(namedMatch[1]).padStart(2, '0');
    const mon = MONTH_NAME_MAP[String(namedMatch[2] || '').toLowerCase()] || '';
    const year = namedMatch[3];
    if (mon) date = `${year}-${mon}-${day}`;
  }

  // 2. Numeric DD/MM/YYYY or DD-MM-YYYY: e.g. "11/10/2026"
  if (!date) {
    const dmyMatch = text.match(/\b(0?[1-9]|[12]\d|3[01])[\/\-.](0?[1-9]|1[0-2])[\/\-.](20\d{2})\b/);
    if (dmyMatch) {
      date = `${dmyMatch[3]}-${String(dmyMatch[2]).padStart(2, '0')}-${String(dmyMatch[1]).padStart(2, '0')}`;
    }
  }

  // 3. ISO YYYY-MM-DD: e.g. "2026-11-18"
  if (!date) {
    const isoMatch = text.match(/\b(20\d{2})[\/\-.](0?[1-9]|1[0-2])[\/\-.](0?[1-9]|[12]\d|3[01])\b/);
    if (isoMatch) {
      date = `${isoMatch[1]}-${String(isoMatch[2]).padStart(2, '0')}-${String(isoMatch[3]).padStart(2, '0')}`;
    }
  }

  // Extract transfer time HH:MM(:SS)? — skip status-bar times by preferring times near date/label or with seconds
  const timeMatches = [...text.matchAll(/\b([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.]([0-5]\d))?\b/g)];
  if (timeMatches.length) {
    const withSeconds = timeMatches.find((m) => m[3] !== undefined);
    const picked = withSeconds || timeMatches[timeMatches.length - 1];
    time = `${String(picked[1]).padStart(2, '0')}:${picked[2]}`;
  }

  return { date, time };
}

async function detectReceiptDateTimeFromFile(file) {
  if (!file) return null;
  try {
    const url = URL.createObjectURL(file);
    try {
      const mod = await import('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js');
      const Tesseract = mod.default || mod;
      const result = await Tesseract.recognize(url, 'eng+ind');
      const parsed = extractReceiptDateTime(result?.data?.text || '');
      return (parsed.date || parsed.time) ? parsed : null;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function localPaymentParts() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    timezoneOffsetMinutes: -now.getTimezoneOffset()
  };
}

function timezoneOffsetLabel(offsetValue) {
  const offset = Number(offsetValue);
  if (!Number.isInteger(offset)) return 'Timezone unavailable';
  const sign = offset >= 0 ? '+' : '-';
  const absolute = Math.abs(offset);
  return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

function timezoneOffsetForLocalPayment(date, time, fallback) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return fallback;
  const clock = /^\d{2}:\d{2}$/.test(String(time || '')) ? time : '12:00';
  const local = new Date(`${date}T${clock}:00`);
  return Number.isNaN(local.getTime()) ? fallback : -local.getTimezoneOffset();
}

function normalizeTimeEntry(value = '') {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
}

function isValidTimeEntry(value = '') {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function cardMode() {
  const currentProofs = proofStore.proofs.filter((proof) => proof.current_request !== false);
  const statuses = currentProofs.map((proof) => String(proof.status || '').toLowerCase());
  const isFullPaid = typeof document !== 'undefined' && Boolean(document.querySelector('.public-delivery-invoice.is-paid'));
  if (proofStore.locked || statuses.includes('confirmed')) {
    return {
      className: 'is-confirmed',
      note: isFullPaid ? 'Full payment confirmed' : 'Deposit confirmed',
      action: 'View'
    };
  }
  if (statuses.includes('pending')) return { className: 'is-pending', note: 'Waiting for review', action: 'Manage' };
  if (!proofStore.askOpen) {
    return {
      className: '',
      note: proofStore.proofs.length ? (isFullPaid ? 'Full payment confirmed' : 'Deposit confirmed') : 'No active payment request.',
      action: proofStore.proofs.length ? 'View' : 'Pending'
    };
  }
  if (statuses.includes('rejected')) return { className: 'is-rejected', note: 'Proof rejected. Upload a replacement.', action: 'Replace' };
  return { className: '', note: 'Upload up to 3 transfer screenshots.', action: 'Upload' };
}

function updateCard(row) {
  if (!row) return;
  const mode = cardMode();
  row.classList.remove('is-pending', 'is-rejected', 'is-confirmed');
  if (mode.className) row.classList.add(mode.className);
  const note = proofStore.loading
    ? 'Loading payment proofs…'
    : (proofStore.error || mode.note);
  const action = proofStore.loading ? 'Wait' : mode.action;
  const noteElement = row.querySelector('.public-payment-proof-note');
  const actionElement = row.querySelector('.public-payment-proof-action');
  if (noteElement.textContent !== note) noteElement.textContent = note;
  if (actionElement.textContent !== action) actionElement.textContent = action;
  const disabled = !!proofStore.loading || proofStore.busy || mode.action === 'Pending';
  if (row.disabled !== disabled) row.disabled = disabled;
  const historyButton = row.parentElement?.querySelector('.public-payment-proof-history');
  if (historyButton) {
    historyButton.hidden = !(mode.action === 'Upload' && proofStore.proofs.length > 0);
    historyButton.disabled = !!proofStore.loading || proofStore.busy;
  }
}

function updateAllCards() {
  document.querySelectorAll('.public-payment-proof-card').forEach(updateCard);
}

async function fetchProofs({ force = false } = {}) {
  if (proofStore.loading) return proofStore.loading;
  if (proofStore.loaded && !force) return proofStore.proofs;
  proofStore.error = '';
  proofStore.loading = fetch(`/api/public-payment-proofs?slug=${encodeURIComponent(slugFromPath())}`, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Could not load payment proofs.');
      proofStore.proofs = Array.isArray(data.proofs) ? data.proofs : [];
      proofStore.cashPayment = data.cash_payment && typeof data.cash_payment === 'object' ? data.cash_payment : null;
      proofStore.locked = !!data.locked;
      proofStore.askOpen = data.ask_open !== false;
      proofStore.loaded = true;
      return proofStore.proofs;
    })
    .catch((error) => {
      proofStore.error = error?.message || 'Could not load payment proofs.';
      throw error;
    })
    .finally(() => {
      proofStore.loading = null;
      updateAllCards();
      if (proofStore.modal) renderModal();
    });
  updateAllCards();
  return proofStore.loading;
}

function clearUploadDraft() {
  if (!proofStore.uploadDraft) return;
  proofStore.uploadDraft.previews.forEach((url) => URL.revokeObjectURL(url));
  proofStore.uploadDraft = null;
}

function openUploadDetails(files) {
  const selected = Array.from(files || []).slice(0, MAX_IMAGES);
  if (!selected.length) return;
  clearUploadDraft();
  const local = localPaymentParts();
  const draft = {
    files: selected,
    previews: selected.map((file) => URL.createObjectURL(file)),
    paymentDate: local.date,
    paymentTime: local.time,
    timezoneOffsetMinutes: local.timezoneOffsetMinutes,
    ocrStatus: 'scanning',
    userEdited: false,
  };
  proofStore.uploadDraft = draft;
  proofStore.error = '';
  if (proofStore.modal) renderModal();
  else openModal(document.activeElement);

  detectReceiptDateTimeFromFile(selected[0]).then((detected) => {
    if (proofStore.uploadDraft !== draft) return;
    if (detected && !draft.userEdited) {
      if (detected.date) draft.paymentDate = detected.date;
      if (detected.time) draft.paymentTime = detected.time;
      draft.timezoneOffsetMinutes = timezoneOffsetForLocalPayment(
        draft.paymentDate,
        draft.paymentTime,
        draft.timezoneOffsetMinutes
      );
      draft.ocrStatus = 'detected';
    } else if (draft.userEdited) {
      draft.ocrStatus = 'manual';
    } else {
      draft.ocrStatus = 'fallback';
    }
    if (proofStore.modal) renderModal();
  });
}

function chooseFiles() {
  if (proofStore.busy || proofStore.locked) return;
  const input = document.createElement('input');
  input.className = 'public-payment-proof-input';
  input.type = 'file';
  input.accept = 'image/*';
  input.multiple = true;
  input.addEventListener('change', () => {
    openUploadDetails(input.files);
    input.remove();
  }, { once: true });
  window.addEventListener('focus', () => {
    setTimeout(() => { if (!input.files?.length) input.remove(); }, 0);
  }, { once: true });
  document.body.appendChild(input);
  input.click();
}

async function uploadProof(draft = proofStore.uploadDraft) {
  const selected = Array.from(draft?.files || []).slice(0, MAX_IMAGES);
  if (!selected.length || proofStore.busy || draft !== proofStore.uploadDraft || draft.ocrStatus === 'scanning' || !isValidTimeEntry(draft.paymentTime)) return;
  proofStore.busy = true;
  proofStore.error = '';
  updateAllCards();
  if (proofStore.modal) renderModal();
  try {
    const images = [];
    for (const file of selected) images.push(await readProofFile(file));
    const response = await fetch('/api/payment-proof-submit', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: slugFromPath(),
        images,
        paymentDate: String(draft.paymentDate || ''),
        paymentTime: String(draft.paymentTime || ''),
        paymentTimezoneOffsetMinutes: draft.timezoneOffsetMinutes
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || 'Could not upload proof.');
    clearUploadDraft();
    await fetchProofs({ force: true });
  } catch (error) {
    proofStore.error = error?.message || 'Could not upload proof.';
  } finally {
    proofStore.busy = false;
    updateAllCards();
    if (proofStore.modal) renderModal();
  }
}

function createButton(label, className = '', onClick = null) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `public-payment-proof-button${className ? ` ${className}` : ''}`;
  button.textContent = label;
  if (onClick) button.addEventListener('click', onClick);
  return button;
}

function closeModal() {
  if (!proofStore.modal) return;
  clearUploadDraft();
  proofStore.modal.remove();
  proofStore.modal = null;
  document.body.style.removeProperty('overflow');
  proofStore.previousFocus?.focus?.();
  proofStore.previousFocus = null;
}

function openLightboxUrl(src, alt = 'Payment proof full preview') {
  if (!proofStore.modal) return;
  const overlay = document.createElement('div');
  overlay.className = 'public-payment-proof-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Payment proof image');
  const head = document.createElement('div');
  head.className = 'public-payment-proof-lightbox-head';
  const close = createButton('Close', '', () => overlay.remove());
  head.appendChild(close);
  const image = document.createElement('img');
  image.className = 'public-payment-proof-lightbox-image';
  image.src = src;
  image.alt = alt;
  overlay.append(head, image);
  proofStore.modal.querySelector('.public-payment-proof-sheet').appendChild(overlay);
  close.focus();
}

function openLightbox(proof) {
  openLightboxUrl(imageUrl(proof));
}

function showDeleteConfirmation(proof) {
  if (!proofStore.modal) return;
  const overlay = document.createElement('div');
  overlay.className = 'public-payment-proof-confirm';
  overlay.setAttribute('role', 'alertdialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'public-proof-delete-title');
  overlay.setAttribute('aria-describedby', 'public-proof-delete-message');
  const card = document.createElement('div');
  card.className = 'public-payment-proof-confirm-card';
  const title = document.createElement('h2');
  title.id = 'public-proof-delete-title';
  title.textContent = 'Delete payment proof?';
  const message = document.createElement('p');
  message.id = 'public-proof-delete-message';
  message.textContent = 'This proof will be permanently removed. You can upload a replacement afterward.';
  const actions = document.createElement('div');
  actions.className = 'public-payment-proof-confirm-actions';
  const cancel = createButton('Cancel', '', () => overlay.remove());
  const remove = createButton('Delete', 'is-danger', async () => {
    cancel.disabled = true;
    remove.disabled = true;
    remove.textContent = 'Deleting…';
    proofStore.error = '';
    try {
      const response = await fetch('/api/public-payment-proof-delete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: slugFromPath(), proofId: proof.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Could not delete payment proof.');
      overlay.remove();
      await fetchProofs({ force: true });
      if (!proofStore.proofs.length) closeModal();
      else renderModal();
    } catch (error) {
      proofStore.error = error?.message || 'Could not delete payment proof.';
      overlay.remove();
      renderModal();
    }
  });
  actions.append(cancel, remove);
  card.append(title, message, actions);
  overlay.appendChild(card);
  proofStore.modal.querySelector('.public-payment-proof-sheet').appendChild(overlay);
  cancel.focus();
}

function renderUploadForm(sheet) {
  const draft = proofStore.uploadDraft;
  if (!draft) return;

  const head = document.createElement('header');
  head.className = 'public-payment-proof-head is-upload';
  const heading = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = 'Payment Details';
  const subtitle = document.createElement('p');
  subtitle.className = 'public-payment-proof-subtitle';
  subtitle.textContent = 'Verify transfer date and time before uploading';
  heading.append(title, subtitle);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'public-payment-proof-close';
  close.setAttribute('aria-label', 'Close payment proof upload');
  close.textContent = '×';
  close.addEventListener('click', closeModal);
  head.append(heading, close);

  const form = document.createElement('form');
  form.className = 'public-payment-proof-upload-form';
  const previews = document.createElement('div');
  previews.className = `public-payment-proof-upload-grid${draft.previews.length === 1 ? ' is-single' : ''}`;
  draft.previews.forEach((url, index) => {
    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = 'public-payment-proof-upload-thumb';
    thumb.setAttribute('aria-label', `Preview selected payment proof ${index + 1}`);
    thumb.addEventListener('click', () => openLightboxUrl(url, `Selected payment proof ${index + 1}`));
    const image = document.createElement('img');
    image.src = url;
    image.alt = `Selected payment proof ${index + 1}`;
    const zoomHint = document.createElement('span');
    zoomHint.className = 'public-payment-proof-zoom-hint';
    zoomHint.textContent = 'Tap to zoom';
    thumb.append(image, zoomHint);
    previews.appendChild(thumb);
  });

  const fields = document.createElement('div');
  fields.className = 'public-payment-proof-upload-fields public-payment-proof-field-group';
  const dateLabel = document.createElement('label');
  dateLabel.textContent = 'Payment Date';
  const dateControl = document.createElement('span');
  dateControl.className = 'public-payment-proof-date-control';
  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.value = draft.paymentDate;
  dateInput.disabled = proofStore.busy;
  dateInput.addEventListener('input', () => {
    draft.userEdited = true;
    if (draft.ocrStatus !== 'scanning') draft.ocrStatus = 'manual';
    draft.paymentDate = dateInput.value;
    draft.timezoneOffsetMinutes = timezoneOffsetForLocalPayment(draft.paymentDate, draft.paymentTime, draft.timezoneOffsetMinutes);
    updateTimezoneNote();
  });
  const dateChevron = document.createElement('span');
  dateChevron.className = 'public-payment-proof-date-chevron';
  dateChevron.setAttribute('aria-hidden', 'true');
  dateChevron.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 6 4.5 4 4.5-4"/></svg>';
  dateControl.append(dateInput, dateChevron);
  dateLabel.appendChild(dateControl);
  const timeLabel = document.createElement('label');
  timeLabel.textContent = 'Payment Time';
  let uploadAction = null;
  const timeControl = document.createElement('span');
  timeControl.className = 'public-payment-proof-time-entry';
  const timeInput = document.createElement('input');
  timeInput.type = 'text';
  timeInput.className = 'public-payment-proof-time-text';
  timeInput.inputMode = 'numeric';
  timeInput.autocomplete = 'off';
  timeInput.maxLength = 5;
  timeInput.placeholder = 'HH:MM';
  timeInput.value = draft.paymentTime;
  timeInput.setAttribute('aria-label', 'Payment time, enter four digits such as 1309');
  timeInput.disabled = proofStore.busy;

  const timeError = document.createElement('small');
  timeError.className = 'public-payment-proof-time-error';
  timeError.hidden = true;
  timeError.textContent = 'Enter a valid 24-hour time, for example 1309.';

  const syncTimeValidity = () => {
    const valid = isValidTimeEntry(draft.paymentTime);
    timeInput.setAttribute('aria-invalid', valid ? 'false' : 'true');
    timeError.hidden = valid;
    if (uploadAction) uploadAction.disabled = proofStore.busy || draft.ocrStatus === 'scanning' || !valid;
  };

  let nativeTimeInput = null;
  const applyTimeValue = (value) => {
    const normalized = normalizeTimeEntry(value);
    timeInput.value = normalized;
    if (nativeTimeInput) nativeTimeInput.value = isValidTimeEntry(normalized) ? normalized : '';
    draft.paymentTime = normalized;
    draft.userEdited = true;
    if (draft.ocrStatus !== 'scanning') draft.ocrStatus = 'manual';
    draft.timezoneOffsetMinutes = timezoneOffsetForLocalPayment(
      draft.paymentDate,
      draft.paymentTime,
      draft.timezoneOffsetMinutes
    );
    syncTimeValidity();
    updateTimezoneNote();
  };

  timeInput.addEventListener('focus', () => timeInput.select());
  timeInput.addEventListener('input', () => applyTimeValue(timeInput.value));

  const nativeTimeControl = document.createElement('span');
  nativeTimeControl.className = 'public-payment-proof-native-time';
  nativeTimeControl.setAttribute('title', 'Use device time picker');
  nativeTimeControl.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/></svg>';
  nativeTimeInput = document.createElement('input');
  nativeTimeInput.type = 'time';
  nativeTimeInput.step = '60';
  nativeTimeInput.value = isValidTimeEntry(draft.paymentTime) ? draft.paymentTime : '';
  nativeTimeInput.disabled = proofStore.busy;
  nativeTimeInput.setAttribute('aria-label', 'Open device time picker');
  nativeTimeInput.addEventListener('input', () => {
    if (isValidTimeEntry(nativeTimeInput.value)) applyTimeValue(nativeTimeInput.value);
  });
  nativeTimeInput.addEventListener('change', () => {
    if (isValidTimeEntry(nativeTimeInput.value)) applyTimeValue(nativeTimeInput.value);
  });
  nativeTimeControl.appendChild(nativeTimeInput);
  const timeControls = document.createElement('span');
  timeControls.className = 'public-payment-proof-time-controls';
  timeControls.append(timeInput, nativeTimeControl);
  timeControl.append(timeControls, timeError);
  timeLabel.appendChild(timeControl);
  fields.append(dateLabel, timeLabel);

  const timezone = document.createElement('div');
  timezone.className = 'public-payment-proof-ocr-status';
  timezone.setAttribute('role', 'status');
  timezone.setAttribute('aria-live', 'polite');
  timezone.setAttribute('aria-atomic', 'true');
  const updateTimezoneNote = () => {
    const status = draft.ocrStatus || 'fallback';
    const copy = {
      scanning: ['Reading receipt date & time…', 'Upload Proof will be available when scanning finishes.'],
      detected: ['Receipt details detected', 'Please verify the date and time before uploading.'],
      manual: ['Manual edits retained', 'Your changes were kept. Please verify before uploading.'],
      fallback: ['Couldn’t read receipt automatically', 'Check or enter the transfer date and time manually.'],
    }[status] || ['Check transfer details', 'Please verify the date and time before uploading.'];
    timezone.className = `public-payment-proof-ocr-status is-${status}`;
    const indicator = document.createElement('span');
    indicator.className = 'public-payment-proof-ocr-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    const message = document.createElement('span');
    message.className = 'public-payment-proof-ocr-copy';
    const title = document.createElement('strong');
    title.textContent = copy[0];
    const detail = document.createElement('small');
    detail.textContent = `${copy[1]} · ${timezoneOffsetLabel(draft.timezoneOffsetMinutes)}.`;
    message.append(title, detail);
    timezone.replaceChildren(indicator, message);
  };
  updateTimezoneNote();
  form.append(previews, fields, timezone);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (draft.ocrStatus === 'scanning') return;
    if (!isValidTimeEntry(draft.paymentTime)) {
      syncTimeValidity();
      timeInput.focus();
      return;
    }
    uploadProof(draft);
  });

  sheet.append(head, form);
  if (proofStore.error) {
    const error = document.createElement('p');
    error.className = 'public-payment-proof-error';
    error.setAttribute('role', 'alert');
    error.textContent = proofStore.error;
    sheet.appendChild(error);
  }
  const actions = document.createElement('footer');
  actions.className = 'public-payment-proof-actions';
  const cancel = createButton('Cancel', '', () => {
    clearUploadDraft();
    if (proofStore.proofs.length) renderModal();
    else closeModal();
  });
  const isScanning = draft.ocrStatus === 'scanning';
  const upload = createButton(
    proofStore.busy ? 'Uploading…' : 'Upload Proof',
    'is-primary',
    () => uploadProof(draft)
  );
  if (proofStore.busy) upload.setAttribute('aria-busy', 'true');
  uploadAction = upload;
  cancel.disabled = proofStore.busy;
  syncTimeValidity();
  upload.disabled = proofStore.busy || isScanning || !isValidTimeEntry(draft.paymentTime);
  actions.append(cancel, upload);
  sheet.appendChild(actions);
}

function renderModal() {
  const overlay = proofStore.modal;
  if (!overlay) return;
  const sheet = overlay.querySelector('.public-payment-proof-sheet');
  sheet.replaceChildren();
  if (proofStore.uploadDraft) {
    renderUploadForm(sheet);
    return;
  }

  const head = document.createElement('header');
  head.className = 'public-payment-proof-head';
  const heading = document.createElement('div');
  const eyebrow = document.createElement('p');
  eyebrow.textContent = proofStore.locked ? 'View' : 'Manage';
  const title = document.createElement('strong');
  title.textContent = 'Payment Proof';
  heading.append(eyebrow, title);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'public-payment-proof-close';
  close.setAttribute('aria-label', 'Close payment proof');
  close.textContent = '×';
  close.addEventListener('click', closeModal);
  head.append(close, heading);

  const body = document.createElement('div');
  body.className = 'public-payment-proof-body';
  if (!proofStore.proofs.length && !proofStore.cashPayment) {
    const empty = document.createElement('p');
    empty.className = 'public-payment-proof-empty';
    empty.textContent = proofStore.locked ? 'No payment proof is available.' : 'No payment proof uploaded yet.';
    body.appendChild(empty);
  } else {
    proofStore.proofs.forEach((proof, index) => {
      const entry = document.createElement('article');
      entry.className = 'public-payment-proof-entry';
      const thumb = document.createElement('button');
      thumb.type = 'button';
      thumb.className = 'public-payment-proof-thumb';
      thumb.setAttribute('aria-label', `View payment proof ${index + 1}`);
      thumb.addEventListener('click', () => openLightbox(proof));
      const image = document.createElement('img');
      image.src = imageUrl(proof);
      image.alt = `Payment proof ${index + 1}`;
      image.loading = 'lazy';
      thumb.appendChild(image);

      const meta = document.createElement('div');
      meta.className = 'public-payment-proof-meta';
      const metaHead = document.createElement('div');
      metaHead.className = 'public-payment-proof-meta-head';
      const name = document.createElement('strong');
      name.textContent = proofStore.proofs.length === 1 ? 'Transfer Receipt' : `Receipt ${index + 1}`;
      const status = document.createElement('span');
      status.className = `public-payment-proof-status is-${String(proof.status || 'processed').toLowerCase()}`;
      status.textContent = statusLabel(proof.status);
      metaHead.append(name, status);
      const times = document.createElement('dl');
      times.className = 'public-payment-proof-times';
      const addTime = (label, value, note = '') => {
        const row = document.createElement('div');
        const term = document.createElement('dt');
        term.textContent = label;
        const detail = document.createElement('dd');
        detail.textContent = value;
        if (note) {
          const small = document.createElement('small');
          small.textContent = note;
          detail.append(document.createElement('br'), small);
        }
        row.append(term, detail);
        times.appendChild(row);
      };
      const paymentTimeLabel = paymentLabel(proof.payment_date || proof.reported_payment_date, proof.payment_time || proof.reported_payment_time);
      addTime('Payment Time', paymentTimeLabel || '—');
      addTime('Upload Time', proof.uploaded_at ? uploadedLabel(proof.uploaded_at) : '—');
      meta.append(metaHead, times);
      entry.append(thumb, meta);

      const proofSetReadOnly = proofStore.locked || proofStore.proofs.some((item) =>
        !DELETABLE_STATUSES.has(String(item.status || '').toLowerCase())
      );
      if (!proofSetReadOnly && DELETABLE_STATUSES.has(String(proof.status || '').toLowerCase())) {
        entry.appendChild(createButton('Delete', 'is-danger', () => showDeleteConfirmation(proof)));
      }
      body.appendChild(entry);
    });
    if (proofStore.cashPayment) {
      const cp = proofStore.cashPayment;
      const entry = document.createElement('article');
      entry.className = 'public-payment-proof-entry';
      const meta = document.createElement('div');
      meta.className = 'public-payment-proof-meta';
      const metaHead = document.createElement('div');
      metaHead.className = 'public-payment-proof-meta-head';
      const name = document.createElement('strong');
      name.textContent = 'Cash Payment';
      const status = document.createElement('span');
      status.className = 'public-payment-proof-status is-confirmed';
      status.textContent = 'Confirmed';
      metaHead.append(name, status);
      const times = document.createElement('dl');
      times.className = 'public-payment-proof-times';
      const addRow = (label, value) => {
        const row = document.createElement('div');
        const term = document.createElement('dt');
        term.textContent = label;
        const detail = document.createElement('dd');
        detail.textContent = value;
        row.append(term, detail);
        times.appendChild(row);
      };
      const amt = Math.max(0, Math.round(Number(cp.amount) || 0));
      addRow('Amount', `Rp ${amt.toLocaleString('id-ID')}`);
      addRow('Payment Time', paymentLabel(cp.payment_date, cp.payment_time) || '—');
      meta.append(metaHead, times);
      entry.append(meta);
      body.appendChild(entry);
    }
  }

  sheet.append(head, body);
  if (proofStore.error) {
    const error = document.createElement('p');
    error.className = 'public-payment-proof-error';
    error.setAttribute('role', 'alert');
    error.textContent = proofStore.error;
    sheet.appendChild(error);
  }

  const currentProofs = proofStore.proofs.filter((proof) => proof.current_request !== false);
  const hasPending = currentProofs.some((proof) => String(proof.status || '').toLowerCase() === 'pending');
  const hasRejected = currentProofs.some((proof) => String(proof.status || '').toLowerCase() === 'rejected');
  if (!proofStore.locked && hasRejected && !hasPending) {
    const actions = document.createElement('footer');
    actions.className = 'public-payment-proof-actions';
    const replace = createButton(proofStore.busy ? 'Uploading…' : 'Upload replacement', 'is-primary', chooseFiles);
    replace.disabled = proofStore.busy;
    actions.appendChild(replace);
    sheet.appendChild(actions);
  }
}

function trapModalFocus(event) {
  if (!proofStore.modal) return;
  if (event.key === 'Escape') {
    const transient = proofStore.modal.querySelector('.public-payment-proof-confirm,.public-payment-proof-lightbox');
    if (transient) transient.remove();
    else closeModal();
    return;
  }
  if (event.key !== 'Tab') return;
  const transient = proofStore.modal.querySelector('.public-payment-proof-confirm,.public-payment-proof-lightbox');
  const focusable = [...(transient || proofStore.modal).querySelectorAll('button:not(:disabled),[href],input:not(:disabled),[tabindex]:not([tabindex="-1"])')];
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function openModal(trigger) {
  if (proofStore.modal) return;
  proofStore.previousFocus = trigger || document.activeElement;
  const overlay = document.createElement('div');
  overlay.className = 'public-payment-proof-overlay';
  overlay.setAttribute('role', 'presentation');
  const sheet = document.createElement('section');
  sheet.className = 'public-payment-proof-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', 'Payment Proof');
  overlay.appendChild(sheet);
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) closeModal();
  });
  overlay.addEventListener('keydown', trapModalFocus);
  proofStore.modal = overlay;
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
  renderModal();
  overlay.querySelector('.public-payment-proof-close')?.focus();
  if (!proofStore.uploadDraft) fetchProofs({ force: true }).catch(() => {});
}

function createProofCard() {
  const wrap = document.createElement('div');
  wrap.className = 'public-payment-proof-wrap';
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'public-payment-proof-card';
  row.setAttribute('aria-label', 'Payment Proof');

  const icon = document.createElement('span');
  icon.className = 'public-payment-proof-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = 'PAY';
  const copy = document.createElement('span');
  copy.className = 'public-payment-proof-copy';
  const label = document.createElement('span');
  label.className = 'public-payment-proof-label';
  label.textContent = 'Payment Proof';
  const note = document.createElement('span');
  note.className = 'public-payment-proof-note';
  copy.append(label, note);
  const action = document.createElement('span');
  action.className = 'public-payment-proof-action';
  row.append(icon, copy, action);
  row.addEventListener('click', () => {
    if (proofStore.error && !proofStore.loaded) {
      fetchProofs({ force: true }).catch(() => {});
      return;
    }
    const mode = cardMode();
    if (mode.action === 'Upload') chooseFiles();
    else if (mode.action !== 'Pending') openModal(row);
  });

  const history = document.createElement('button');
  history.type = 'button';
  history.className = 'public-payment-proof-history';
  history.textContent = 'VIEW';
  history.setAttribute('aria-label', 'View previous payment proofs');
  history.hidden = true;
  history.addEventListener('click', () => openModal(row));
  wrap.append(row, history);
  updateCard(row);
  return wrap;
}

function sync() {
  ensureStyle();
  const invoiceRow = document.querySelector('.public-delivery-card .public-delivery-invoice');
  if (!invoiceRow) return;
  let proofWrap = document.querySelector('.public-delivery-card .public-payment-proof-wrap');
  if (!proofWrap) {
    proofWrap = createProofCard();
    invoiceRow.insertAdjacentElement('afterend', proofWrap);
  }
  if (!proofStore.loaded && !proofStore.loading) fetchProofs().catch(() => {});
}

function boot() {
  sync();
  const root = document.getElementById('root') || document.body;
  const observer = new MutationObserver(sync);
  observer.observe(root, { childList: true, subtree: true });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
