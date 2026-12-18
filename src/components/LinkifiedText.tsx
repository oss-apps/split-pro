import { splitHttpLinks } from '~/utils/linkifyText';

export const LinkifiedText = ({ text }: { text: string }) =>
  splitHttpLinks(text).map((slice, index) =>
    slice.href ? (
      <a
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
