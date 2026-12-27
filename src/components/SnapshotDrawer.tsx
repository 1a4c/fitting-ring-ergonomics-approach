import { useState } from 'react';
import { Download, Trash2, X } from 'lucide-react';
import type { SavedSnapshot } from '../types/twin';

interface SnapshotDrawerProps {
  open: boolean;
  onClose: () => void;
  snapshots: SavedSnapshot[];
  onSaveSnapshot: (name: string) => void;
  onLoadSnapshot: (snap: SavedSnapshot) => void;
  onDeleteSnapshot: (id: string) => void;
}

export function SnapshotDrawer({
  open,
  onClose,
  snapshots,
  onSaveSnapshot,
  onLoadSnapshot,
  onDeleteSnapshot,
}: SnapshotDrawerProps) {
  const [name, setName] = useState('');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const label =
      name.trim() ||
      `配置快照 #${snapshots.length + 1}`;
    onSaveSnapshot(label);
    setName('');
  };

  const handleExportCsv = () => {
    if (snapshots.length === 0) return;
    const header = [
      '名稱',
      '建立時間',
      '情境',
      'I_LED(mA)',
      'f_PPG(Hz)',
      'f_MAG(Hz)',
      'PMIC效率',
      'DoD',
      'SQI',
      '總功耗(mW)',
      '續航(小時)',
      '單位資料成本(NT$/SQI-h)',
      '淨目標值J',
    ].join(',');
    const rows = snapshots.map((s) =>
      [
        `"${s.name.replace(/"/g, '""')}"`,
        `"${s.createdAt}"`,
        s.scenario,
        s.operating.ledCurrentMa,
        s.operating.ppgFreqHz,
        s.operating.magFreqHz,
        s.hardware.pmicEfficiency.toFixed(2),
        s.hardware.dod.toFixed(2),
        s.summary.sqi.toFixed(1),
        s.summary.powerMw.toFixed(2),
        s.summary.batteryHours.toFixed(1),
        s.summary.costPerSqiHourTwd.toFixed(4),
        s.summary.objectiveValue.toFixed(2),
      ].join(','),
    );
    const blob = new Blob(['\uFEFF' + [header, ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'smart-ring-digital-twin-snapshots.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="w-full max-w-md h-full bg-[#0F151E] border-l border-slate-800 flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <h3 className="text-base font-semibold text-slate-100">
            工程參數快照比較
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded transition-colors cursor-pointer"
            aria-label="關閉快照面板"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 border-b border-slate-800 space-y-3">
          <label className="block text-xs text-slate-400">
            儲存目前參數組合至本機瀏覽器（localStorage）
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：夜間超省電 Buck 89%"
              className="flex-1 px-3 py-2 text-xs bg-[#0B0F14] border border-slate-700 rounded text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium bg-cyan-500 hover:bg-cyan-400 text-[#0B0F14] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              儲存快照
            </button>
          </div>
        </form>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {snapshots.length === 0 ? (
            <div className="text-xs text-slate-500 text-center py-12 leading-relaxed">
              尚未儲存任何快照。調整好取樣頻率、λ 權重或 PMIC 效率後，可在此建立對照紀錄並匯出 CSV。
            </div>
          ) : (
            snapshots.map((snap) => (
              <div
                key={snap.id}
                className="p-4 bg-[#111720] border border-slate-800 rounded-md space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-slate-100">
                      {snap.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {snap.createdAt} · η={(snap.hardware.pmicEfficiency * 100).toFixed(0)}% · DoD={(snap.hardware.dod * 100).toFixed(0)}%
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteSnapshot(snap.id)}
                    className="p-1 text-slate-500 hover:text-red-400 transition-colors cursor-pointer"
                    title="刪除快照"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/70 text-[11px] font-mono tabular-nums">
                  <div>
                    <span className="text-slate-500 block font-sans">SQI</span>
                    <span className="text-emerald-400">{snap.summary.sqi.toFixed(1)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">總功耗</span>
                    <span className="text-slate-200">{snap.summary.powerMw.toFixed(2)} mW</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block font-sans">續航</span>
                    <span className="text-cyan-400">{snap.summary.batteryHours.toFixed(1)} h</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onLoadSnapshot(snap);
                    onClose();
                  }}
                  className="w-full py-1.5 text-xs font-medium text-cyan-300 border border-slate-700 hover:border-cyan-500/60 rounded transition-colors cursor-pointer"
                >
                  載入此配置
                </button>
              </div>
            ))
          )}
        </div>

        <div className="p-4 border-t border-slate-800">
          <button
            type="button"
            disabled={snapshots.length === 0}
            onClick={handleExportCsv}
            className="w-full py-2.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            匯出比較表 CSV
          </button>
        </div>
      </div>
    </div>
  );
}
