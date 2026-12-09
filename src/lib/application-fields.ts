// The Application Fields on the Profile page: the short answers an application
// form asks for. The Profile form and the MCP tools both read this list.

export const APPLICATION_FIELDS = [
  { key: "first_name", label: "First name", half: true },
  { key: "last_name", label: "Last name", half: true },
  { key: "email", label: "Email", half: true },
  { key: "phone", label: "Phone", half: true },
  { key: "address", label: "Address" },
  { key: "city", label: "City", half: true },
  { key: "state", label: "State", half: true },
  { key: "current_title", label: "Current title", half: true },
  { key: "current_company", label: "Current company", half: true },
  { key: "linkedin", label: "LinkedIn URL" },
  { key: "github", label: "GitHub URL", half: true },
  { key: "website", label: "Website / Portfolio", half: true },
  { key: "substack", label: "Substack / Blog" },
] as const satisfies readonly { key: string; label: string; half?: boolean }[];

export type ApplicationFieldKey = (typeof APPLICATION_FIELDS)[number]["key"];
