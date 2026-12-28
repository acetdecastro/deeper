import { formatSmallNumber } from '../game/format';

interface DigButtonProps {
  orePerTap: number;
  effectiveMetersPerTap: number;
  disabled: boolean;
  onDig: () => void;
}

export function DigButton({
  orePerTap,
  effectiveMetersPerTap,
  disabled,
  onDig,
}: DigButtonProps) {
  return (
    <section>
      <button
        type="button"
        onClick={onDig}
        disabled={disabled}
        className="w-full min-h-[76px] py-4 px-6 bg-neutral-900 text-white font-bold text-lg uppercase tracking-widest border-2 border-neutral-900 select-none touch-manipulation cursor-pointer transition-transform duration-75 hover:bg-neutral-800 active:scale-[0.98] active:bg-neutral-700 disabled:bg-neutral-400 disabled:border-neutral-400 disabled:cursor-not-allowed"
      >
        <div>DIG</div>
        <div className="text-xs font-normal normal-case tracking-normal text-neutral-300 mt-1 tabular-nums">
          +{orePerTap.toLocaleString()} ore · +{formatSmallNumber(effectiveMetersPerTap)} m
        </div>
      </button>
    </section>
  );
}
