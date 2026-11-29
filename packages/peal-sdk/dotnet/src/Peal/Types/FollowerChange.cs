using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Followers over a range: how many at its end, and how many more than at its start. `gained` counts from the first day Peal read the account when that is within the range, as Peal keeps followers from the day a channel is connected.
/// </summary>
[Serializable]
public record FollowerChange : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many followers there were at the range's end; null where Peal has read none.
    /// </summary>
    [JsonPropertyName("current")]
    public int? Current { get; set; }

    /// <summary>
    /// How many more followers than at the range's start, fewer when negative; null where Peal has read none.
    /// </summary>
    [JsonPropertyName("gained")]
    public int? Gained { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
