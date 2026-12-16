import { READER_MODELS, readerKeys, readerSchema, type ReaderConfig } from '@/lib/admin/rollouts/shared';
import { field } from './api';

const labels = { model: 'Main model', effort: 'Reasoning effort', cache: 'Prompt cache' };
const choices: Record<ReaderConfig[keyof ReaderConfig], string> = {
  ...READER_MODELS,
  low: 'Low',
  medium: 'Medium',
  off: 'Off',
  '5m': '5 minutes',
  '1h': '1 hour',
};

export function ReaderSettings({
  value,
  onChange,
  disabled,
}: {
  value: ReaderConfig;
  onChange: (value: ReaderConfig) => void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0 border-y border-border py-4">
      <legend className="pr-2 text-sm font-medium text-foreground">Meal reader</legend>
      <div className="grid gap-3 text-sm text-muted-foreground sm:grid-cols-3">
        {readerKeys.map((key) => (
          <label key={key} className="grid min-w-0 gap-2">
            {labels[key]}
            <select
              className={field}
              value={value[key]}
              onChange={(e) => onChange(readerSchema.parse({ ...value, [key]: e.target.value }))}
            >
              {readerSchema.shape[key].options.map((option) => (
                <option value={option} key={option}>{choices[option]}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        V3 always uses the full prompt and named fields. Food matching stays on Haiku 5.5.{' '}
        {value.cache === 'off'
          ? 'Each request pays the regular input rate.'
          : `Cache writes cost ${value.cache === '5m' ? '1.25' : '2'}× the regular input rate.`}
      </p>
    </fieldset>
  );
}
