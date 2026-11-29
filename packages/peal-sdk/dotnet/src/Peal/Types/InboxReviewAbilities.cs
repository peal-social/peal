using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a location's channel can do about its reviews: read them, answer one, delete the location's reply.
/// </summary>
[Serializable]
public record InboxReviewAbilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether Peal can read the location's reviews.
    /// </summary>
    [JsonPropertyName("read")]
    public required InboxAbilityStanding Read { get; set; }

    /// <summary>
    /// Whether the location can answer a review from Peal.
    /// </summary>
    [JsonPropertyName("reply")]
    public required InboxAbilityStanding Reply { get; set; }

    /// <summary>
    /// Whether the location's reply to a review can be deleted from Peal.
    /// </summary>
    [JsonPropertyName("withdraw")]
    public required InboxAbilityStanding Withdraw { get; set; }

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
