import { ArrowRight, ChevronRight, Play, RotateCcw } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, IconButton } from "@/components/ui/form/Button";
import { SearchField } from "@/components/ui/form/SearchField";
import { Select } from "@/components/ui/form/Select";
import { chapters, pathLabel, steps, type Lesson } from "./catalog";
import { createStepSearch } from "./search";

interface Props {
  resume?: Lesson;
  query: string;
  onSearch: (query: string) => void;
  onStart: (step: Lesson) => void;
}

export function TourContents({ resume, query, onSearch, onStart }: Props) {
  const { t } = useTranslation();
  const [chapter, selectChapter] = useState(resume?.chapter ?? chapters[0]!);
  const search = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const searching = !!query.trim();
  const searchSteps = useMemo(() => createStepSearch(t), [t]);
  const shown = useMemo(
    () => (searching ? searchSteps(query) : steps.filter((step) => step.chapter === chapter)),
    [chapter, query, searching, searchSteps],
  );
  const [selection, setSelection] = useState(() =>
    searching && resume ? Math.max(0, shown.indexOf(resume)) : 0,
  );
  const startChapter = chapter !== (resume?.chapter ?? chapters[0]);
  const Icon = chapter.icon;
  const changeQuery = (next: string) => {
    setSelection(0);
    onSearch(next);
  };
  useLayoutEffect(() => {
    search.current?.focus();
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement?.closest(".app"))
        search.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  useLayoutEffect(() => {
    selected.current?.scrollIntoView?.({ block: "nearest" });
  }, [selection, query]);
  useLayoutEffect(() => {
    current.current?.scrollIntoView?.({ block: "nearest" });
  }, [chapter, searching]);

  const renderStep = (step: Lesson, index: number) => (
    <button
      type="button"
      key={step.id}
      id={`${listId}-${step.id}`}
      className="tour-result"
      role={searching ? "option" : undefined}
      aria-selected={searching ? index === selection : undefined}
      aria-current={!searching && step === resume ? "step" : undefined}
      tabIndex={searching ? -1 : undefined}
      ref={searching && index === selection ? selected : undefined}
      onClick={() => onStart(step)}
    >
      <span className="tour-result__number" aria-hidden="true">
        {searching ? <step.chapter.icon size={16} /> : step.index + 1}
      </span>
      <span className="tour-result__copy">
        <strong>{t(`tour.steps.${step.id}.title`)}</strong>
        <span>
          {searching && `${t(`tour.chapters.${step.chapter.id}`)} · `}
          {pathLabel(step, t)}
        </span>
      </span>
      <ChevronRight size={14} aria-hidden="true" />
    </button>
  );

  return (
    <div className="tour-contents">
      <div className="tour-contents__tools">
        <SearchField
          inputRef={search}
          className="tour-search"
          value={query}
          hideFilterMenu
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={searching}
          aria-controls={searching ? listId : undefined}
          aria-activedescendant={
            searching && shown[selection] ? `${listId}-${shown[selection].id}` : undefined
          }
          aria-label={t("tour.search")}
          placeholder={t("tour.placeholder")}
          onChange={changeQuery}
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229 ||
              event.ctrlKey ||
              event.altKey ||
              event.metaKey ||
              !searching
            )
              return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              changeQuery("");
            } else if (event.key === "Enter" && shown[selection]) {
              event.preventDefault();
              onStart(shown[selection]);
            } else if (shown.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              const delta = event.key === "ArrowDown" ? 1 : -1;
              setSelection((selection + delta + shown.length) % shown.length);
            }
          }}
        />
        {!searching && (
          <div className="tour-contents__actions">
            {resume && (
              <IconButton label={t("tour.fromStart")} onClick={() => onStart(steps[0]!)}>
                <RotateCcw size={14} />
              </IconButton>
            )}
            <Button
              leading={<Play size={13} />}
              variant="primary"
              onClick={() => onStart(startChapter ? shown[0]! : (resume ?? steps[0]!))}
            >
              {startChapter ? t("tour.startChapter") : resume ? t("tour.resume") : t("tour.start")}
            </Button>
          </div>
        )}
      </div>

      {searching ? (
        <div className="tour-matches">
          <div className="tour-count" role="status">
            {shown.length ? t("tour.results", { total: shown.length }) : t("tour.noMatches")}
          </div>
          <div id={listId} className="tour-list" role="listbox" aria-label={t("tour.search")}>
            {shown.map(renderStep)}
          </div>
        </div>
      ) : (
        <div className="tour-index">
          <nav className="tour-index__nav" aria-label={t("tour.contents")}>
            <div className="tour-count">
              {t("tour.overview", { chapters: chapters.length, steps: steps.length })}
            </div>
            {chapters.map((item) => (
              <button
                type="button"
                key={item.id}
                ref={item === chapter ? current : undefined}
                aria-current={item === chapter ? "true" : undefined}
                onClick={() => selectChapter(item)}
              >
                <item.icon size={15} aria-hidden="true" />
                <span>{t(`tour.chapters.${item.id}`)}</span>
                <ChevronRight size={13} aria-hidden="true" />
              </button>
            ))}
          </nav>
          <Select
            className="tour-index__picker"
            label={t("tour.contents")}
            value={chapter.id}
            options={chapters.map((item) => ({
              value: item.id,
              label: t(`tour.chapters.${item.id}`),
            }))}
            onChange={(id) => selectChapter(chapters.find((item) => item.id === id)!)}
          />
          <section className="tour-index__chapter" key={chapter.id}>
            <div className="tour-index__heading">
              <span className="tour-icon">
                <Icon size={20} aria-hidden="true" />
              </span>
              <div>
                <h3>{t(`tour.chapters.${chapter.id}`)}</h3>
                <span className="tour-count">{t("tour.stepCount", { total: shown.length })}</span>
              </div>
              {!startChapter && resume && (
                <Button
                  variant="ghost"
                  size="sm"
                  trailing={<ArrowRight size={14} />}
                  onClick={() => onStart(shown[0]!)}
                >
                  {t("tour.startChapter")}
                </Button>
              )}
            </div>
            <div className="tour-list">{shown.map(renderStep)}</div>
          </section>
        </div>
      )}
      {!searching && (
        <p className="tour-contents__note">
          {resume
            ? `${t("tour.resume")} · ${t(`tour.steps.${resume.id}.title`)}`
            : t("tour.description")}
        </p>
      )}
    </div>
  );
}
