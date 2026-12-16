import { READER_MODELS, readerSchema, type ReaderConfig } from '@/lib/admin/rollouts/shared';
import { field } from './api';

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
        <label className="grid min-w-0 gap-2">
          Main model
          <select
            className={field}
            value={value.model}
            onChange={(e) => onChange({ ...value, model: readerSchema.shape.model.parse(e.target.value) })}
          >
            {readerSchema.shape.model.options.map((model) => (
              <option value={model} key={model}>{READER_MODELS[model]}</option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 gap-2">
          Reasoning effort
          <select
            className={field}
            value={value.effort}
            onChange={(e) => onChange({ ...value, effort: readerSchema.shape.effort.parse(e.target.value) })}
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-2">
          Prompt cache
          <select
            className={field}
            value={value.cache}
            onChange={(e) => onChange({ ...value, cache: readerSchema.shape.cache.parse(e.target.value) })}
          >
            <option value="off">Off</option>
            <option value="5m">5 minutes</option>
            <option value="1h">1 hour</option>
          </select>
        </label>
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
