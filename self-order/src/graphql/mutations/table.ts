import { gql } from '@apollo/client';

export const UPDATE_BATTERY = gql`
  mutation updateBattery(
    $id: ID!
    $battery: Int!
    $charging: Boolean
    $appVersion: String
    $hardware: DeviceHardwareInput
  ) {
    updateBattery(id: $id, battery: $battery, charging: $charging, appVersion: $appVersion, hardware: $hardware) {
      id
    }
  }
`;
