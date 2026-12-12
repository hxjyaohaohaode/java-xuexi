// Decorative landscape for the route and sign-in screens. Never encodes learner progress.
export function Landscape() {
  return (
    <svg
      className="landscape"
      viewBox="0 0 260 175"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="183" cy="81" r="53" fill="#ffc06e" opacity=".38" />
      <circle cx="183" cy="81" r="44" fill="#ffa248" />
      <path
        d="M0 122 41 107 72 110 109 89 135 100 155 83 190 101 218 79 260 69V175H0Z"
        fill="#a6d6cd"
      />
      <path d="m68 140 76-33 10-2 31-12 9 4 35-13 31-36v127H63Z" fill="#5fb7ae" />
      <path d="m42 144 26-9 38-5 43-14 49-1 39-18 23-15v93H0Z" fill="#268782" />
      <path d="M0 169c45-34 106-32 138-37 55-9 88-8 122-30v73H0Z" fill="#0b6264" />
      <path d="M0 175q26-17 90-21c61-3 122-25 170-24v45Z" fill="#11454c" />
      <path
        d="M160 175q5-11 38-23c27-10-19-14-5-20 13-5 27-6 26-13 8 5-13 10-21 14-7 5 39 5 10 22-7 5-19 11-21 20Z"
        fill="#9ed8c7"
      />
      <path
        d="M49 80c26 0 47-12 44-27-2-14-24-9-17 3s39 6 55-21"
        stroke="#16877d"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeDasharray="3 5"
      />
      <g className="paper-plane">
        <path d="m114 24 43-15-18 36-5-13Z" fill="#0d786e" />
        <path d="m114 24 43-15-29 20Z" fill="#1da899" />
        <path d="M128 29 157 9l-23 23-8 8Z" fill="#0e4249" />
      </g>
      <g fill="#103940">
        {[93, 115, 124, 226, 242, 250].map((x, i) => {
          const y = [159, 154, 155, 145, 148, 150][i],
            h = [22, 30, 21, 36, 62, 47][i];
          return (
            <path
              key={x}
              d={'M' + x + ' ' + (y - h) + 'l' + -h * 0.17 + ' ' + h + 'h' + h * 0.34 + 'Z'}
            />
          );
        })}
      </g>
    </svg>
  );
}
