import { splitHttpLinks } from '~/utils/linkifyText';

export const LinkifiedText = ({ text }: { text: string }) =>
  splitHttpLinks(text).map((slice, index) =>
    slice.href ? (
      <a
        // oxlint-disable-next-line react/no-array-index-key -- Slices are derived purely from `text`, so position is their identity and they hold no state.
        key={index}
        href={slice.href}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all underline"
        onClick={(event) => event.stopPropagation()}
      >
        {slice.text}
      </a>
    ) : (
      slice.text
    ),
  );
