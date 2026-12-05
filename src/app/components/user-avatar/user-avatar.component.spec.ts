import { firstRealPhoto, isDefaultAuth0Avatar, realPhoto } from './user-avatar.component';

const generated =
  'https://s.gravatar.com/avatar/abc?s=480&r=pg&d=https%3A%2F%2Fcdn.auth0.com%2Favatars%2Fjn.png';
const uploaded = 'https://example-bucket.s3.amazonaws.com/avatars/me.jpeg';

describe('profile photos', () => {
  it('spots Auth0’s generated avatar, Gravatar-wrapped or direct', () => {
    expect(isDefaultAuth0Avatar(generated)).toBeTrue();
    expect(isDefaultAuth0Avatar('https://cdn.auth0.com/avatars/jn.png')).toBeTrue();
    expect(isDefaultAuth0Avatar(uploaded)).toBeFalse();
  });

  it('keeps only real photos', () => {
    expect(realPhoto(uploaded)).toBe(uploaded);
    expect(realPhoto(generated)).toBeNull();
    expect(realPhoto(null)).toBeNull();
  });

  it('takes the first real photo', () => {
    expect(firstRealPhoto(uploaded, 'https://other/photo.png')).toBe(uploaded);
    expect(firstRealPhoto(null, uploaded)).toBe(uploaded);
  });

  it('looks past a generated avatar to a real photo', () => {
    // A sign-in token from before the photo was uploaded still carries the generated one.
    expect(firstRealPhoto(generated, uploaded)).toBe(uploaded);
  });

  it('is null when there is no real photo', () => {
    expect(firstRealPhoto(generated, undefined, null)).toBeNull();
    expect(firstRealPhoto()).toBeNull();
  });
});
