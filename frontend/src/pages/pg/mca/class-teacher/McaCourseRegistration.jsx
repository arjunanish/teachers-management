import BaseMcaCourseRegistration, {
  McaCourseRegistrationModal as BaseMcaCourseRegistrationModal,
} from '../student/McaCourseRegistration';

export function McaCourseRegistrationModal(props) {
  return <BaseMcaCourseRegistrationModal {...props} />;
}

export default function McaCourseRegistration(props) {
  return <BaseMcaCourseRegistration {...props} />;
}
