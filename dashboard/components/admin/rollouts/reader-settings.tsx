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

export function ReaderSummary({ value }: { value: ReaderConfig }) {
  return readerKeys.map((key) => (
    <div key={key}>
      <dt className="text-xs text-muted-foreground">{labels[key]}</dt>
      <dd className="mt-1 text-base font-medium">{choices[value[key]]}</dd>
    </div>
  ));
}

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
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="sr-only">Meal reader</legend>
      <div className="grid grid-cols-2 gap-3 text-xs text-muted-foreground sm:grid-cols-3">
        {readerKeys.map((key) => (
          <label key={key} className="grid min-w-0 gap-1.5 first:col-span-2 sm:first:col-span-1">
            {labels[key]}
            <select
              className={field + ' text-foreground'}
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
    </fieldset>
  );
}
