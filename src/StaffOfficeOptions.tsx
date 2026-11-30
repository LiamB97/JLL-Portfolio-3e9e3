import {staffOfficeGroupLabels,staffOfficeLabels} from '../shared/staff-offices';

export default function StaffOfficeOptions({filter=false}: {filter?: boolean}) {
  return <>
    <option value="">{filter ? 'All offices' : 'Unassigned'}</option>
    {filter && <option value="apac">{staffOfficeGroupLabels.apac}</option>}
    {filter && <option value="uk-all">{staffOfficeGroupLabels['uk-all']}</option>}
    {Object.entries(staffOfficeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    {filter && <option value="unassigned">{staffOfficeGroupLabels.unassigned}</option>}
  </>;
}
