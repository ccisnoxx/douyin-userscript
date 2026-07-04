/**
 * Shared contracts for feature-owned Douyin setting definitions.
 */

export type DouYinSettingFeatureOwner = "video-player" | "video-filter";

export type DouYinSettingDefinition<
  TValue,
  TOwner extends DouYinSettingFeatureOwner = DouYinSettingFeatureOwner,
> = Readonly<{
  key: string;
  label: string;
  defaultValue: TValue;
  owner: TOwner;
}>;

export type DouYinSettingKey<TDefinition extends { key: string }> = TDefinition["key"];

export type DouYinSettingDefaultValue<TDefinition extends { defaultValue: unknown }> = TDefinition["defaultValue"];
